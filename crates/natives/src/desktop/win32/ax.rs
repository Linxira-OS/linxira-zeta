use std::ptr::with_exposed_provenance_mut;

use uiautomation::{
	UIElement,
	patterns::{
		UIExpandCollapsePattern, UIInvokePattern, UILegacyIAccessiblePattern, UIScrollItemPattern,
		UISelectionItemPattern, UITogglePattern, UIValuePattern,
	},
	types::{ControlType, ExpandCollapseState, Handle, Point, UIProperty},
	variants::Value,
};
use windows_sys::Win32::{
	Foundation::{E_POINTER, HWND, POINT},
	UI::WindowsAndMessaging::{GA_PARENT, GetAncestor, GetDesktopWindow, IsWindow, WindowFromPoint},
};

use super::{
	super::{
		ax::{AxBounds, AxHandle, AxProps, normalize_role_uia},
		backend::AxBackend,
		control,
		error::{CoreResult, DesktopError, ErrorCode},
		types::DesktopWindow,
	},
	uia, window,
};

/// Ancestors of a hit-tested element searched for the control that owns it.
const MAX_PRESS_ANCESTORS: usize = 8;

pub(super) struct Win32Ax;

impl Win32Ax {
	pub(super) const fn new() -> Self {
		Self
	}

	/// The desktop thread's bounded client. The first call initializes the
	/// thread's COM apartment; later calls clone the cached client instead of
	/// creating another one.
	fn automation(&mut self) -> CoreResult<uia::Automation> {
		uia::Automation::new()
	}

	#[allow(
		clippy::missing_const_for_fn,
		clippy::unnecessary_wraps,
		reason = "in test configuration handle matching can return an error"
	)]
	fn element(handle: &AxHandle) -> CoreResult<&UIElement> {
		match handle {
			AxHandle::Uia(element, _) => Ok(element),
			#[cfg(test)]
			_ => Err(DesktopError::ax_failed("accessibility handle does not belong to UI Automation")),
		}
	}

	/// The control window `handle` is itself, such as a classic edit box's;
	/// `None` for a windowless element drawn inside a parent's window.
	pub(super) fn own_window(handle: &AxHandle) -> CoreResult<Option<HWND>> {
		native_window(Self::element(handle)?)
	}

	fn walker(&mut self) -> CoreResult<uiautomation::UITreeWalker> {
		self.automation()?.get_raw_view_walker()
	}

	/// Top-level window hosting `element`, found through the nearest ancestor
	/// that owns a native window; `None` for the desktop itself.
	pub(super) fn host_root(&mut self, element: &UIElement) -> CoreResult<Option<HWND>> {
		let automation = self.automation()?;
		Self::host_root_with(&automation, element)
	}

	/// [`Self::host_root`] through an operation-scoped client, so the menu
	/// walker never creates another automation object per node.
	pub(super) fn host_root_with(
		automation: &uia::Automation,
		element: &UIElement,
	) -> CoreResult<Option<HWND>> {
		let walker = automation.get_raw_view_walker()?;
		Self::host_root_from(element, &walker, native_window(element)?)
	}

	fn host_root_from(
		element: &UIElement,
		walker: &uiautomation::UITreeWalker,
		mut direct: Option<HWND>,
	) -> CoreResult<Option<HWND>> {
		let mut current = element.clone();
		for depth in 0..64 {
			if let Some(hwnd) = direct {
				let root = window::root(hwnd);
				// SAFETY: GetDesktopWindow has no preconditions.
				return Ok((root != unsafe { GetDesktopWindow() }).then_some(root));
			}
			current = match walker.get_parent(&current) {
				Ok(parent) => parent,
				Err(error) if uia::is_timeout(&error) => {
					return Err(uia::read_error("UI Automation ancestor read", error));
				},
				Err(_) => return Ok(None),
			};
			if depth < 63 {
				direct = native_window(&current)?;
			}
		}
		Ok(None)
	}

	/// Refuses known self-activating providers rather than disabling a foreign
	/// window or trying to undo a foreground steal after the action.
	fn contained(
		&mut self,
		element: &UIElement,
		call: impl FnOnce() -> CoreResult<()>,
	) -> CoreResult<()> {
		Self::contained_root(self.host_root(element)?, call)
	}

	fn contained_root(root: Option<HWND>, call: impl FnOnce() -> CoreResult<()>) -> CoreResult<()> {
		let root = root.ok_or_else(|| {
			DesktopError::ax_failed("cannot establish the native window hosting this UIA element")
		})?;
		window::ensure_pattern_safe(root)?;
		call()
	}

	/// Presses the control under a physical screen point through UI
	/// Automation, for toolkits that drop posted clicks (WPF, `WinUI` 3, Tk,
	/// GTK). Returns whether a pattern ran.
	///
	/// Only controls whose click does the same thing wherever it lands inside
	/// them qualify, so canvases and panes keep pixel semantics and stay
	/// refused. The point must hit `root`'s visible window tree, so an
	/// occluding window is never pressed.
	pub(super) fn invoke_at_point(&mut self, root: HWND, point: POINT) -> CoreResult<bool> {
		// SAFETY: WindowFromPoint takes a scalar point.
		let visible = unsafe { WindowFromPoint(point) };
		if visible.is_null() || window::root(visible) != root {
			return Ok(false);
		}
		// Refuse a hung known root before UI Automation synchronously asks it
		// for its accessibility object.
		uia::ensure_window_responds(root)?;
		let automation = self.automation()?;
		let walker = automation.get_raw_view_walker()?;
		let mut element = automation.element_from_point(Point::new(point.x, point.y))?;
		// A process can own several independent top-level windows. Process ID
		// equality (or an overlapping rectangle) cannot prove this membership.
		if self.host_root(&element)? != Some(root) {
			return Ok(false);
		}
		for _ in 0..MAX_PRESS_ANCESTORS {
			let control_type = element.get_control_type().map_err(ax_error)?;
			if let Some(press) = positionless_press(&element)? {
				let rect = element.get_bounding_rectangle().map_err(ax_error)?;
				if point.x < rect.get_left()
					|| point.x >= rect.get_right()
					|| point.y < rect.get_top()
					|| point.y >= rect.get_bottom()
					|| !element.is_enabled().map_err(ax_error)?
					|| element.is_offscreen().map_err(ax_error)?
					|| self.host_root(&element)? != Some(root)
				{
					return Ok(false);
				}
				// Recheck occlusion after provider queries, before any action.
				// SAFETY: WindowFromPoint takes a scalar point.
				if window::root(unsafe { WindowFromPoint(point) }) != root {
					return Ok(false);
				}
				window::ensure_pattern_safe(root)?;
				press
					.run()
					.map_err(|error| uia::dispatch_error("UIA coordinate action", error))?;
				return Ok(true);
			}
			// Only decorative content may inherit a parent's primary click.
			// Never climb from a canvas/list/tree/split button into an outer
			// invokable container and silently lose the requested coordinates.
			if native_window(&element)? == Some(root)
				|| !matches!(control_type, ControlType::Text | ControlType::Image)
			{
				break;
			}
			element = walker.get_parent(&element).map_err(ax_error)?;
		}
		Ok(false)
	}
}

fn ax_error(error: impl std::fmt::Display + uia::TimeoutHresult) -> DesktopError {
	uia::read_error("UI Automation", error)
}

/// A UIA read made only to confirm a write: a timeout leaves the write
/// unconfirmed rather than turning it into a retryable failure.
fn after_write(error: DesktopError) -> DesktopError {
	if error.code == ErrorCode::Timeout {
		DesktopError::ax_unconfirmed(format!(
			"the UI Automation write may already have taken effect, but its value could not be read \
			 back: {}",
			error.message
		))
	} else {
		error
	}
}

/// Handle for `element` carrying the `RuntimeId` that identifies it across
/// reads, or none when the element reports none. Read as a property:
/// `UIElement::get_runtime_id` leaks the array UI Automation returns.
fn uia_handle(element: UIElement) -> CoreResult<AxHandle> {
	let runtime_id = match element.get_property_value(UIProperty::RuntimeId) {
		Ok(value) => match value.get_value() {
			Ok(Value::ArrayI4(id)) if !id.is_empty() => Some(id.into_boxed_slice()),
			_ => None,
		},
		Err(error) if uia::is_timeout(&error) => {
			return Err(uia::read_error("UI Automation runtime id", error));
		},
		Err(_) => None,
	};
	Ok(AxHandle::Uia(element, runtime_id))
}

/// Native window handle `element` represents, if any. A provider timeout
/// propagates; a provider that does not expose the handle means none.
fn native_window(element: &UIElement) -> CoreResult<Option<HWND>> {
	let raw: isize = match element.get_native_window_handle() {
		Ok(handle) => handle.into(),
		Err(error) if uia::is_timeout(&error) => {
			return Err(uia::read_error("UI Automation native window", error));
		},
		Err(_) => return Ok(None),
	};
	Ok((raw != 0).then(|| with_exposed_provenance_mut(raw as usize)))
}

/// Children of `element` in `walker`'s view. windows-rs reports the null
/// interface ending a child sequence as `E_POINTER`. A timeout propagates;
/// other errors keep the old empty or partial answer.
fn walker_children(
	walker: &uiautomation::UITreeWalker,
	element: &UIElement,
) -> CoreResult<Vec<UIElement>> {
	let mut children = Vec::new();
	let mut next = match walker.get_first_child(element) {
		Ok(child) => child,
		Err(error) if error.code() == E_POINTER => return Ok(children),
		Err(error) if uia::is_timeout(&error) => {
			return Err(uia::read_error("UI Automation children", error));
		},
		Err(_) => return Ok(children),
	};
	loop {
		children.push(next);
		let current = children.last().expect("a child was just pushed");
		match walker.get_next_sibling(current) {
			Ok(sibling) => next = sibling,
			Err(error) if error.code() == E_POINTER => break,
			Err(error) if uia::is_timeout(&error) => {
				return Err(uia::read_error("UI Automation children", error));
			},
			Err(_) => break,
		}
	}
	Ok(children)
}

/// Presses the enabled native button `element` represents through `BM_CLICK`
/// ([`window::click_button`]) while it stays inside `top`. A `WinForms` check
/// box draws itself and keeps its state out of `BM_GETCHECK`, so its Toggle
/// state shows whether the click changed it: unread or unchanged, the click is
/// reported as unconfirmed (an app may manage the box's state itself and leave
/// it as it was).
fn press_button(element: &UIElement, button: HWND, top: HWND) -> CoreResult<()> {
	if window::native_auto_button(button) {
		return window::click_button(button, top);
	}
	let toggle = match element.get_pattern::<UITogglePattern>() {
		Ok(toggle) => toggle,
		Err(error) if uia::is_timeout(&error) => {
			return Err(uia::read_error("UI Automation toggle pattern", error));
		},
		Err(error) => {
			let kind = match element.get_control_type() {
				Ok(kind) => kind,
				Err(error) if uia::is_timeout(&error) => {
					return Err(uia::read_error("UI Automation control type", error));
				},
				Err(error) => {
					return Err(DesktopError::input_failed(format!(
						"the button's control type could not be read ({error}); nothing was clicked"
					)));
				},
			};
			if kind == ControlType::CheckBox {
				return Err(DesktopError::input_failed(format!(
					"the check box's Toggle pattern could not be read ({error}); nothing was clicked"
				)));
			}
			return window::click_button(button, top);
		},
	};
	let before = toggle.get_toggle_state().map_err(|error| {
		DesktopError::input_failed(format!(
			"the check box's state could not be read ({error}); nothing was clicked"
		))
	})?;
	window::click_button(button, top)?;
	match toggle.get_toggle_state() {
		Ok(after) if after != before => Ok(()),
		Ok(_) => Err(DesktopError::ax_unconfirmed(
			"the check box processed its click but its state did not change; the app may manage it \
			 itself or have refused the click; inspect the target before pressing again",
		)),
		Err(error) if uia::is_timeout(&error) => {
			Err(uia::dispatch_error("the check box state read after its click", error))
		},
		Err(error) => Err(DesktopError::input_failed(format!(
			"the check box processed its click and may have changed, but its state could not be read \
			 afterwards ({error}); inspect the target before pressing again"
		))),
	}
}

/// UI Automation pattern performing a control's position-independent click.
enum PositionlessPress {
	Invoke(UIInvokePattern),
	Expand(UIExpandCollapsePattern),
	Collapse(UIExpandCollapsePattern),
	Toggle(UITogglePattern),
	Select(UISelectionItemPattern),
}

impl PositionlessPress {
	fn run(&self) -> Result<(), uiautomation::Error> {
		match self {
			Self::Invoke(pattern) => pattern.invoke(),
			Self::Expand(pattern) => pattern.expand(),
			Self::Collapse(pattern) => pattern.collapse(),
			Self::Toggle(pattern) => pattern.toggle(),
			Self::Select(pattern) => pattern.select(),
		}
	}
}

/// The press for a control whose click does the same thing wherever it lands
/// inside it. Menu items with a submenu toggle it through `ExpandCollapse`,
/// where `Invoke` does nothing.
fn positionless_press(element: &UIElement) -> CoreResult<Option<PositionlessPress>> {
	let control_type = match element.get_control_type() {
		Ok(control_type) => control_type,
		Err(error) if uia::is_timeout(&error) => {
			return Err(uia::read_error("UI Automation control type", error));
		},
		Err(_) => return Ok(None),
	};
	if !coordinate_click_supported(control_type) {
		return Ok(None);
	}
	if control_type == ControlType::MenuItem {
		if let Some(pattern) = uia::optional(
			element.get_pattern::<UIExpandCollapsePattern>(),
			"UI Automation expand pattern",
		)? {
			match pattern.get_state() {
				Ok(ExpandCollapseState::Collapsed | ExpandCollapseState::PartiallyExpanded) => {
					return Ok(Some(PositionlessPress::Expand(pattern)));
				},
				Ok(ExpandCollapseState::Expanded) => {
					return Ok(Some(PositionlessPress::Collapse(pattern)));
				},
				Ok(ExpandCollapseState::LeafNode) => {},
				Err(error) if uia::is_timeout(&error) => {
					return Err(uia::read_error("UI Automation expand state", error));
				},
				Err(_) => {},
			}
		}
	}
	if control_type == ControlType::CheckBox {
		return Ok(uia::optional(
			element.get_pattern::<UITogglePattern>(),
			"UI Automation toggle pattern",
		)?
		.map(PositionlessPress::Toggle));
	}
	if matches!(control_type, ControlType::TabItem | ControlType::RadioButton) {
		return Ok(uia::optional(
			element.get_pattern::<UISelectionItemPattern>(),
			"UI Automation selection pattern",
		)?
		.map(PositionlessPress::Select));
	}
	Ok(uia::optional(element.get_pattern::<UIInvokePattern>(), "UI Automation invoke pattern")?
		.map(PositionlessPress::Invoke))
}

/// Split buttons, trees and list rows have independently clickable subregions;
/// their default action cannot substitute for a pixel-addressed click.
const fn coordinate_click_supported(control_type: ControlType) -> bool {
	matches!(
		control_type,
		ControlType::Button
			| ControlType::MenuItem
			| ControlType::Hyperlink
			| ControlType::CheckBox
			| ControlType::RadioButton
			| ControlType::TabItem
	)
}

/// A text property: a timeout propagates, other errors mean the provider
/// does not expose it.
fn text(result: Result<String, uiautomation::Error>, context: &str) -> CoreResult<Option<String>> {
	Ok(uia::optional(result, context)?.filter(|value| !value.is_empty()))
}

fn actions(element: &UIElement) -> CoreResult<Vec<String>> {
	let can_invoke =
		uia::optional(element.get_pattern::<UIInvokePattern>(), "UI Automation invoke pattern")?
			.is_some();
	let can_toggle =
		uia::optional(element.get_pattern::<UITogglePattern>(), "UI Automation toggle pattern")?
			.is_some();
	let can_select = uia::optional(
		element.get_pattern::<UISelectionItemPattern>(),
		"UI Automation selection pattern",
	)?
	.is_some();
	let can_expand = uia::optional(
		element.get_pattern::<UIExpandCollapsePattern>(),
		"UI Automation expand pattern",
	)?
	.is_some();
	let can_legacy_press = match uia::optional(
		element.get_pattern::<UILegacyIAccessiblePattern>(),
		"UI Automation legacy pattern",
	)? {
		Some(pattern) => {
			uia::optional(pattern.get_default_action(), "UI Automation legacy default action")?
				.is_some_and(|action| !action.is_empty())
		},
		None => false,
	};
	let expand_is_menu = can_expand
		&& match element.get_control_type() {
			Ok(control_type) => control_type == ControlType::MenuItem,
			Err(error) if uia::is_timeout(&error) => {
				return Err(uia::read_error("UI Automation control type", error));
			},
			Err(_) => false,
		};
	let mut actions = Vec::with_capacity(8);
	if can_invoke || can_toggle || can_select || can_legacy_press || expand_is_menu {
		actions.push("press".to_string());
	}
	if can_invoke {
		actions.push("invoke".to_string());
	}
	if can_toggle {
		actions.push("toggle".to_string());
	}
	if can_expand {
		actions.push("expand".to_string());
		actions.push("collapse".to_string());
	}
	if can_select {
		actions.push("select".to_string());
	}
	if uia::optional(
		element.get_pattern::<UIScrollItemPattern>(),
		"UI Automation scroll-item pattern",
	)?
	.is_some()
	{
		actions.push("scrollintoview".to_string());
	}
	Ok(actions)
}

fn pattern_value(element: &UIElement) -> CoreResult<Option<String>> {
	let Some(pattern) =
		uia::optional(element.get_pattern::<UIValuePattern>(), "UI Automation value pattern")?
	else {
		return Ok(None);
	};
	uia::optional(pattern.get_value(), "UI Automation value")
}

fn legacy_value(element: &UIElement) -> CoreResult<Option<String>> {
	let Some(pattern) = uia::optional(
		element.get_pattern::<UILegacyIAccessiblePattern>(),
		"UI Automation legacy pattern",
	)?
	else {
		return Ok(None);
	};
	uia::optional(pattern.get_value(), "UI Automation legacy value")
}

fn value(element: &UIElement) -> CoreResult<Option<String>> {
	if let Some(value) = pattern_value(element)?.filter(|value| !value.is_empty()) {
		return Ok(Some(value));
	}
	Ok(legacy_value(element)?.filter(|value| !value.is_empty()))
}

fn truncate(value: impl ToString) -> String {
	let value = value.to_string();
	if value.chars().count() <= 200 {
		value
	} else {
		value
			.chars()
			.take(199)
			.chain(std::iter::once('…'))
			.collect()
	}
}

impl AxBackend for Win32Ax {
	fn window_id(&mut self, handle: &AxHandle, windows: &[DesktopWindow]) -> CoreResult<String> {
		let root = self.host_root(Self::element(handle)?)?.ok_or_else(|| {
			DesktopError::ax_failed("cannot establish the native window hosting this UIA element")
		})?;
		// SAFETY: IsWindow validates the provider-supplied native handle.
		if unsafe { IsWindow(root) } == 0 {
			return Err(DesktopError::window_not_found("the UIA element's window no longer exists"));
		}
		let address = root.expose_provenance();
		windows
			.iter()
			.find(|window| window.id.parse::<usize>().ok() == Some(address))
			.map(|window| window.id.clone())
			.ok_or_else(|| {
				DesktopError::window_not_found(
					"the UIA element's exact native window is not an available target",
				)
			})
	}

	fn window_root(&mut self, window: &DesktopWindow) -> CoreResult<AxHandle> {
		let address = window.id.parse::<usize>().map_err(|_| {
			DesktopError::ax_failed(format!("invalid Win32 window id '{}'", window.id))
		})?;
		// A hung window's thread cannot answer UIA's synchronous request for
		// its accessibility object; fail before that call is made.
		uia::ensure_window_responds(with_exposed_provenance_mut(address))?;
		let handle = Handle::from(address as isize);
		let element = self.automation()?.element_from_handle(handle)?;
		uia_handle(element)
	}

	fn props(&mut self, handle: &AxHandle) -> CoreResult<AxProps> {
		let element = Self::element(handle)?;
		let control_type = element.get_control_type().map_err(ax_error)?;
		let native_role = control_type.to_string();
		let walker = self.walker()?;
		let child_count = walker_children(&walker, element)?
			.len()
			.min(u32::MAX as usize) as u32;
		// UIA rectangles already use physical desktop pixels, the same
		// native coordinate space as window metadata and capture geometry.
		let bounds = match element.get_bounding_rectangle() {
			Ok(rect) => Some(AxBounds {
				x:      f64::from(rect.get_left()),
				y:      f64::from(rect.get_top()),
				width:  f64::from(rect.get_right()) - f64::from(rect.get_left()),
				height: f64::from(rect.get_bottom()) - f64::from(rect.get_top()),
			}),
			Err(error) if uia::is_timeout(&error) => {
				return Err(uia::read_error("UI Automation bounds", error));
			},
			Err(_) => None,
		};
		Ok(AxProps {
			#[cfg(test)]
			read_as_fingerprint: None,
			role: normalize_role_uia(&native_role),
			native_role,
			title: text(element.get_name(), "UI Automation name")?,
			value: value(element)?,
			description: text(element.get_help_text(), "UI Automation help text")?,
			enabled: match element.is_enabled() {
				Ok(enabled) => enabled,
				Err(error) if uia::is_timeout(&error) => {
					return Err(uia::read_error("UI Automation enabled state", error));
				},
				Err(_) => false,
			},
			focused: match element.has_keyboard_focus() {
				Ok(focused) => focused,
				Err(error) if uia::is_timeout(&error) => {
					return Err(uia::read_error("UI Automation focus state", error));
				},
				Err(_) => false,
			},
			bounds,
			actions: actions(element)?,
			child_count,
			identity: None,
			partial: false,
			label_complete: false,
			selected: false,
			role_name: None,
			unread_children: 0,
		})
	}

	fn children(&mut self, handle: &AxHandle) -> CoreResult<Vec<AxHandle>> {
		let element = Self::element(handle)?;
		walker_children(&self.walker()?, element)?
			.into_iter()
			.map(uia_handle)
			.collect()
	}

	fn parent(&mut self, handle: &AxHandle) -> CoreResult<Option<AxHandle>> {
		let element = Self::element(handle)?;
		match self.walker()?.get_parent(element) {
			Ok(parent) => Ok(Some(uia_handle(parent)?)),
			Err(error) if uia::is_timeout(&error) => {
				Err(uia::read_error("UI Automation parent", error))
			},
			Err(_) => Ok(None),
		}
	}

	fn perform(&mut self, handle: &AxHandle, action: &str) -> CoreResult<()> {
		let element = Self::element(handle)?;
		let action = action.trim().to_ascii_lowercase();
		// Preserve containment's walker-then-HWND query order, retaining even
		// an absent direct handle so the fallback never queries it twice. A
		// provider timeout is not an absent walker: nothing was dispatched.
		let walker = match self.walker() {
			Ok(walker) => Some(walker),
			Err(error) if error.code == ErrorCode::Timeout => {
				return Err(error);
			},
			Err(_) => None,
		};
		let direct = if walker.is_some() {
			native_window(element)?
		} else {
			None
		};
		// A native-button candidate's Invoke lookup, made before containment and
		// reused after it: asking a provider again could reach the Invoke this
		// route avoids, which takes the foreground.
		let mut invoke = None;
		if matches!(action.as_str(), "press" | "invoke")
			&& let Some((hwnd, button)) =
				direct.and_then(|hwnd| window::native_button(hwnd).map(|state| (hwnd, state)))
		{
			// The top-level window now, before any provider call runs app code.
			let top = window::root(hwnd);
			// Only native-button candidates query Invoke before containment.
			// Other controls keep the containment guard ahead of provider calls.
			if action == "press"
				|| invoke
					.insert(element.get_pattern::<UIInvokePattern>())
					.is_ok()
			{
				return match button {
					window::NativeButton::Disabled => Err(DesktopError::input_failed(format!(
						"button {} is disabled, or its window is (behind a dialog, for instance); \
						 nothing was clicked",
						hwnd.expose_provenance()
					))),
					window::NativeButton::Enabled => press_button(element, hwnd, top),
				};
			}
		}
		let root = match walker {
			Some(walker) => Self::host_root_from(element, &walker, direct)?,
			None => None,
		};
		Self::contained_root(root, || match action.as_str() {
			"press" => {
				if let Some(pattern) = positionless_press(element)? {
					control::dispatching()?;
					return pattern
						.run()
						.map_err(|error| uia::dispatch_error("UIA press", error));
				}
				if let Some(pattern) = uia::optional(
					element.get_pattern::<UIInvokePattern>(),
					"UI Automation invoke pattern",
				)? {
					control::dispatching()?;
					return pattern
						.invoke()
						.map_err(|error| uia::dispatch_error("UIA invoke", error));
				}
				if let Some(pattern) = uia::optional(
					element.get_pattern::<UITogglePattern>(),
					"UI Automation toggle pattern",
				)? {
					control::dispatching()?;
					return pattern
						.toggle()
						.map_err(|error| uia::dispatch_error("UIA toggle", error));
				}
				if let Some(pattern) = uia::optional(
					element.get_pattern::<UISelectionItemPattern>(),
					"UI Automation selection pattern",
				)? {
					control::dispatching()?;
					return pattern
						.select()
						.map_err(|error| uia::dispatch_error("UIA select", error));
				}
				let pattern = element
					.get_pattern::<UILegacyIAccessiblePattern>()
					.map_err(ax_error)?;
				if pattern.get_default_action().map_err(ax_error)?.is_empty() {
					return Err(DesktopError::ax_failed("UIA element has no default press action"));
				}
				control::dispatching()?;
				pattern
					.do_default_action()
					.map_err(|error| uia::dispatch_error("UIA default action", error))
			},
			"invoke" => {
				let pattern = match invoke {
					Some(Ok(pattern)) => pattern,
					Some(Err(error)) => return Err(ax_error(error)),
					None => element.get_pattern::<UIInvokePattern>().map_err(ax_error)?,
				};
				control::dispatching()?;
				pattern
					.invoke()
					.map_err(|error| uia::dispatch_error("UIA invoke", error))
			},
			"toggle" => {
				let pattern = element.get_pattern::<UITogglePattern>().map_err(ax_error)?;
				control::dispatching()?;
				pattern
					.toggle()
					.map_err(|error| uia::dispatch_error("UIA toggle", error))
			},
			"expand" => {
				let pattern = element
					.get_pattern::<UIExpandCollapsePattern>()
					.map_err(ax_error)?;
				control::dispatching()?;
				pattern
					.expand()
					.map_err(|error| uia::dispatch_error("UIA expand", error))
			},
			"collapse" => {
				let pattern = element
					.get_pattern::<UIExpandCollapsePattern>()
					.map_err(ax_error)?;
				control::dispatching()?;
				pattern
					.collapse()
					.map_err(|error| uia::dispatch_error("UIA collapse", error))
			},
			"select" => {
				let pattern = element
					.get_pattern::<UISelectionItemPattern>()
					.map_err(ax_error)?;
				control::dispatching()?;
				pattern
					.select()
					.map_err(|error| uia::dispatch_error("UIA select", error))
			},
			"scrollintoview" => {
				let pattern = element
					.get_pattern::<UIScrollItemPattern>()
					.map_err(ax_error)?;
				control::dispatching()?;
				pattern
					.scroll_into_view()
					.map_err(|error| uia::dispatch_error("UIA scroll into view", error))
			},
			other => {
				Err(DesktopError::ax_failed(format!("unsupported UI Automation action '{other}'")))
			},
		})
	}

	fn set_value(&mut self, handle: &AxHandle, text: &str) -> CoreResult<()> {
		let element = Self::element(handle)?;
		let password = match element.is_password() {
			Ok(password) => Some(password),
			Err(error) if uia::is_timeout(&error) => {
				return Err(uia::read_error("UI Automation password state", error));
			},
			Err(_) => None,
		};
		let secure = password.unwrap_or(true);
		let hwnd = native_window(element)?.map(super::value_write::combo_target);
		let class = hwnd.map_or_default(window::class_name);
		let parent_class = hwnd.map_or_default(|hwnd| {
			// SAFETY: GetAncestor only queries the native control's true parent.
			window::class_name(unsafe { GetAncestor(hwnd, GA_PARENT) })
		});
		match super::value_write::route(&class, &parent_class) {
			super::value_write::ValueRoute::Combo => {
				return super::value_write::set_combo(
					hwnd.ok_or_else(|| {
						DesktopError::ax_failed(
							"combo box has no native window; select the item via press/click instead",
						)
					})?,
					text,
					element.is_enabled().map_err(ax_error)?,
					secure,
				);
			},
			super::value_write::ValueRoute::RefuseCombo => {
				return Err(DesktopError::ax_failed(
					"this combo box cannot notify the app through setValue; select the item via \
					 press/click instead",
				));
			},
			super::value_write::ValueRoute::Edit => {
				return super::value_write::set_edit(
					hwnd.ok_or_else(|| DesktopError::ax_failed("text field has no native window"))?,
					text,
					element.is_enabled().map_err(ax_error)?,
					password,
				);
			},
			super::value_write::ValueRoute::Pattern => self.contained(element, || {
				let pattern = element.get_pattern::<UIValuePattern>().map_err(ax_error)?;
				pattern
					.set_value(text)
					.map_err(|error| uia::dispatch_error("UIA setValue", error))
			})?,
		}
		// Password providers cannot supply evidence, so do not query hidden
		// or protected representations just to discard them.
		let pattern = if password == Some(true) {
			None
		} else {
			pattern_value(element).map_err(after_write)?
		};
		let legacy = if password != Some(true) && pattern.is_none() {
			legacy_value(element).map_err(after_write)?
		} else {
			None
		};
		let read = pattern.as_deref().or(legacy.as_deref());
		if read.is_some_and(|read| super::value_write::rich_edit_holds(&class, text, read)) {
			return Ok(());
		}
		super::value_write::verdict(text, pattern.as_deref(), legacy.as_deref(), password)
	}

	fn focus(&mut self, handle: &AxHandle) -> CoreResult<()> {
		Self::element(handle)?
			.set_focus()
			.map_err(|error| uia::dispatch_error("UIA focus", error))
	}

	fn element_at(&mut self, x: f64, y: f64) -> CoreResult<Option<AxHandle>> {
		let point = Point::new(x.round() as i32, y.round() as i32);
		// A hit test is a UIA root call: when the topmost window is known,
		// refuse a hung one before asking it for its accessibility object.
		// SAFETY: WindowFromPoint takes a scalar point.
		let visible = unsafe { WindowFromPoint(POINT { x: point.get_x(), y: point.get_y() }) };
		if !visible.is_null() {
			uia::ensure_window_responds(window::root(visible))?;
		}
		let element = self.automation()?.element_from_point(point)?;
		Ok(Some(uia_handle(element)?))
	}

	fn focused_element(&mut self) -> CoreResult<Option<AxHandle>> {
		let element = self.automation()?.get_focused_element()?;
		Ok(Some(uia_handle(element)?))
	}

	fn attributes(&mut self, handle: &AxHandle) -> CoreResult<Vec<(String, String)>> {
		let element = Self::element(handle)?;
		let properties = [
			UIProperty::RuntimeId,
			UIProperty::BoundingRectangle,
			UIProperty::ProcessId,
			UIProperty::ControlType,
			UIProperty::LocalizedControlType,
			UIProperty::Name,
			UIProperty::AcceleratorKey,
			UIProperty::AccessKey,
			UIProperty::HasKeyboardFocus,
			UIProperty::IsKeyboardFocusable,
			UIProperty::IsEnabled,
			UIProperty::AutomationId,
			UIProperty::ClassName,
			UIProperty::HelpText,
			UIProperty::ClickablePoint,
			UIProperty::Culture,
			UIProperty::IsControlElement,
			UIProperty::IsContentElement,
			UIProperty::IsPassword,
			UIProperty::NativeWindowHandle,
			UIProperty::ItemType,
			UIProperty::IsOffscreen,
			UIProperty::Orientation,
			UIProperty::FrameworkId,
			UIProperty::IsRequiredForForm,
			UIProperty::ItemStatus,
			UIProperty::AriaRole,
			UIProperty::AriaProperties,
			UIProperty::ProviderDescription,
			UIProperty::FullDescription,
		];
		let mut attributes = Vec::with_capacity(properties.len());
		for property in properties {
			match element.get_property_value(property) {
				Ok(value) if !value.is_null() => {
					attributes.push((property.to_string(), truncate(value)));
				},
				Ok(_) => {},
				Err(error) if uia::is_timeout(&error) => {
					return Err(uia::read_error("UI Automation attribute read", error));
				},
				Err(_) => {},
			}
		}
		Ok(attributes)
	}

	/// `RuntimeId`s are only unique among live elements. A provider timeout is
	/// not proof the element is gone, so it propagates rather than reading as
	/// absent. Any other failure to read the stored element counts as gone: a
	/// needless new ref is harmless, a ref renewed onto another element is not.
	fn alive(&mut self, handle: &AxHandle) -> CoreResult<bool> {
		let element = Self::element(handle)?;
		match element.get_process_id() {
			Ok(_) => Ok(true),
			Err(error) if uia::is_timeout(&error) => {
				Err(uia::read_error("UI Automation liveness read", error))
			},
			Err(_) => Ok(false),
		}
	}
}

#[cfg(test)]
mod tests {
	use windows_sys::Win32::UI::{
		Input::KeyboardAndMouse::EnableWindow,
		WindowsAndMessaging::{BS_PUSHBUTTON, DestroyWindow},
	};

	use super::{
		super::{
			super::error::ErrorCode,
			window::tests::{ButtonThread, button, button_parent, click_messages, clicks, record},
		},
		*,
	};

	#[test]
	fn native_buttons_are_pressed_by_their_click_message_and_never_behind_a_dialog() {
		let fixture = ButtonThread::new();
		let (parent_id, pushed_id) = fixture.run(|| {
			let parent = button_parent();
			let pushed = button(parent, "BUTTON", BS_PUSHBUTTON as u32);
			record(pushed);
			(parent as usize, pushed as usize)
		});
		let parent = parent_id as HWND;
		let pushed = pushed_id as HWND;
		let mut ax = Win32Ax::new();
		let element = ax
			.automation()
			.unwrap()
			.element_from_handle(Handle::from(pushed.expose_provenance() as isize))
			.unwrap();
		let handle = uia_handle(element).unwrap();

		// The button's own synchronous click must finish before the action
		// returns.
		ax.perform(&handle, "press").unwrap();
		assert_eq!(fixture.run(|| (clicks(), click_messages())), (1, 1));
		ax.perform(&handle, "invoke").unwrap();
		assert_eq!(fixture.run(|| (clicks(), click_messages())), (2, 2));

		// A form behind its modal dialog: refused with nothing sent, never
		// handed on to UI Automation.
		// SAFETY: the fixture keeps the window alive.
		unsafe { EnableWindow(parent, 0) };
		let error = ax.perform(&handle, "press").unwrap_err();
		assert!(matches!(error.code, ErrorCode::InputFailed), "{error:?}");
		assert_eq!(fixture.run(|| (clicks(), click_messages())), (2, 2));
		// SAFETY: the fixture thread owns the window.
		fixture.run(move || unsafe { DestroyWindow(parent_id as HWND) });
	}

	#[test]
	fn coordinate_click_rejects_controls_with_position_dependent_subregions() {
		for role in [
			ControlType::SplitButton,
			ControlType::TreeItem,
			ControlType::ListItem,
			ControlType::Pane,
			ControlType::Custom,
			ControlType::Document,
		] {
			assert!(!coordinate_click_supported(role), "{role:?}");
		}
		for role in [
			ControlType::Button,
			ControlType::CheckBox,
			ControlType::RadioButton,
			ControlType::TabItem,
		] {
			assert!(coordinate_click_supported(role), "{role:?}");
		}
	}
}
