//! Bounded UI Automation client shared by the Windows accessibility and menu
//! backends.
//!
//! `uiautomation` creates the v1 `CUIAutomation` class, whose calls can wait
//! for a hung provider without a client-side bound. Every element and tree
//! walker here comes from `CUIAutomation8` (`IUIAutomation2`) with an explicit
//! connection and transaction timeout, so a provider that stops answering
//! fails with a UIA timeout instead of blocking the desktop session forever.

use std::{cell::RefCell, fmt::Display};

use uiautomation::{
	UIElement, UITreeWalker,
	types::{Handle, Point},
};
use windows::{
	Win32::{
		Foundation::HWND,
		System::Com::{CLSCTX_ALL, COINIT_MULTITHREADED, CoCreateInstance, CoInitializeEx},
		UI::Accessibility::{CUIAutomation8, IUIAutomation2},
	},
	core::HRESULT,
};
use windows_sys::Win32::{
	Foundation::{ERROR_ACCESS_DENIED, ERROR_INVALID_WINDOW_HANDLE, GetLastError, HWND as SysHwnd},
	UI::WindowsAndMessaging::{
		SMTO_ABORTIFHUNG, SMTO_BLOCK, SMTO_ERRORONEXIT, SendMessageTimeoutW, WM_NULL,
	},
};

use super::super::error::{CoreResult, DesktopError};

/// Milliseconds a client attempt to connect to a provider may take before
/// failing with `UIA_E_TIMEOUT`.
pub(super) const UIA_CONNECTION_TIMEOUT_MS: u32 = 2_000;
/// Milliseconds a UI Automation transaction (a provider call) may take before
/// failing with `UIA_E_TIMEOUT`.
pub(super) const UIA_TRANSACTION_TIMEOUT_MS: u32 = 5_000;
/// Milliseconds a native liveness probe may wait for a known window's thread.
pub(super) const WINDOW_PROBE_TIMEOUT_MS: u32 = 2_000;

/// `UIA_E_TIMEOUT`, the HRESULT UI Automation returns when a provider
/// connection or transaction exceeds the configured timeout.
const UIA_E_TIMEOUT: i32 = 0x8013_1505_u32 as i32;
/// `ERROR_TIMEOUT` (`WAIT_TIMEOUT`) as an HRESULT.
const ERROR_TIMEOUT: i32 = 0x8007_05b4_u32 as i32;

/// Whether `code` is one of the HRESULTs that mean a UI Automation provider
/// did not answer in time.
pub(super) const fn is_timeout_code(code: i32) -> bool {
	code == UIA_E_TIMEOUT || code == ERROR_TIMEOUT
}

/// A UI Automation or Windows error whose HRESULT can be classified.
pub(super) trait TimeoutHresult {
	fn hresult(&self) -> Option<HRESULT>;
}

impl TimeoutHresult for uiautomation::Error {
	fn hresult(&self) -> Option<HRESULT> {
		self.result()
	}
}

impl TimeoutHresult for windows::core::Error {
	fn hresult(&self) -> Option<HRESULT> {
		Some(self.code())
	}
}

/// Whether `error` is a timeout from UIA or the platform.
pub(super) fn is_timeout(error: &impl TimeoutHresult) -> bool {
	error
		.hresult()
		.is_some_and(|hresult| is_timeout_code(hresult.0))
}

/// Maps a read-time UIA failure: a timeout means nothing was dispatched, every
/// other failure keeps its existing `AxFailed` shape.
pub(super) fn read_error(context: &str, error: impl Display + TimeoutHresult) -> DesktopError {
	if is_timeout(&error) {
		DesktopError::timeout(format!(
			"{context} did not answer within {UIA_TRANSACTION_TIMEOUT_MS} ms; nothing was \
			 dispatched: {error}"
		))
	} else {
		DesktopError::ax_failed(format!("{context} failed: {error}"))
	}
}

/// Maps a UIA failure after an action or mutation was dispatched. A timeout
/// cannot prove the action did not run, so it is unconfirmed rather than a
/// retryable `Timeout`.
pub(super) fn dispatch_error(context: &str, error: impl Display + TimeoutHresult) -> DesktopError {
	if is_timeout(&error) {
		DesktopError::ax_unconfirmed(format!(
			"{context} timed out after {UIA_TRANSACTION_TIMEOUT_MS} ms and may already have taken \
			 effect; inspect the target before replaying: {error}"
		))
	} else {
		DesktopError::ax_failed(format!(
			"{context} failed and may already have taken effect; do not replay automatically: {error}"
		))
	}
}

/// Whether a UIA result means the queried item is absent. A timeout
/// propagates as `Timeout`; any other error keeps the old absent semantics
/// for providers that do not support the pattern or property.
pub(super) fn optional<T>(
	result: Result<T, uiautomation::Error>,
	context: &str,
) -> CoreResult<Option<T>> {
	match result {
		Ok(value) => Ok(Some(value)),
		Err(error) if is_timeout(&error) => Err(read_error(context, error)),
		Err(_) => Ok(None),
	}
}

thread_local! {
	/// One bounded client per desktop thread. UI Automation interfaces are
	/// apartment-bound and `!Send`, so this is never shared across threads;
	/// cloning the handle only AddRefs the client context. Reusing it keeps
	/// every node read from creating another `CUIAutomation8` or calling
	/// `CoInitializeEx` again.
	static CLIENT: RefCell<Option<IUIAutomation2>> = const { RefCell::new(None) };
}

/// The bounded UI Automation client. Its `IUIAutomation2` is `!Send`, so every
/// clone is used on the desktop session thread that created the cached client
/// and owns every element read from it.
#[derive(Clone)]
pub(super) struct Automation {
	inner: IUIAutomation2,
}

impl Automation {
	/// Returns the thread's bounded client, initializing this thread's COM
	/// apartment first when no client exists yet.
	pub(super) fn new() -> CoreResult<Self> {
		CLIENT.with(|slot| {
			if let Some(inner) = slot.borrow().as_ref() {
				return Ok(Self { inner: inner.clone() });
			}
			// SAFETY: initializes only this thread's COM apartment, with no
			// reserved data.
			let result = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
			if result.is_err() {
				return Err(DesktopError::ax_failed(format!(
					"cannot initialize the UI Automation COM apartment: {result:?}"
				)));
			}
			let inner = Self::create_client()?;
			*slot.borrow_mut() = Some(inner.clone());
			Ok(Self { inner })
		})
	}

	/// Creates a fresh bounded client without caching it. Callers with their
	/// own COM apartment, such as the menu walker, keep the client alive only
	/// for that operation so a later apartment cannot reuse it.
	pub(super) fn new_direct_uncached() -> CoreResult<Self> {
		Self::create_client().map(|inner| Self { inner })
	}

	fn create_client() -> CoreResult<IUIAutomation2> {
		// SAFETY: CUIAutomation8 is an in-process class created without an
		// outer unknown.
		let inner: IUIAutomation2 = unsafe { CoCreateInstance(&CUIAutomation8, None, CLSCTX_ALL) }
			.map_err(|error| {
				DesktopError::ax_failed(format!(
					"cannot create the bounded UI Automation client (CUIAutomation8): {error}"
				))
			})?;
		// SAFETY: both setters only store scalars on this live client.
		unsafe {
			inner
				.SetConnectionTimeout(UIA_CONNECTION_TIMEOUT_MS)
				.map_err(|error| {
					DesktopError::ax_failed(format!(
						"cannot set the UI Automation connection timeout: {error}"
					))
				})?;
			inner
				.SetTransactionTimeout(UIA_TRANSACTION_TIMEOUT_MS)
				.map_err(|error| {
					DesktopError::ax_failed(format!(
						"cannot set the UI Automation transaction timeout: {error}"
					))
				})?;
		}
		Ok(inner)
	}

	pub(super) fn element_from_handle(&self, handle: Handle) -> CoreResult<UIElement> {
		let hwnd: HWND = handle.into();
		// SAFETY: Windows validates the opaque HWND; the client owns the call.
		let element = unsafe { self.inner.ElementFromHandle(hwnd) }
			.map_err(|error| read_error("UI Automation element lookup", error))?;
		Ok(element.into())
	}

	pub(super) fn element_from_point(&self, point: Point) -> CoreResult<UIElement> {
		// SAFETY: the point is scalar data; the client owns the call.
		let element = unsafe { self.inner.ElementFromPoint(point.into()) }
			.map_err(|error| read_error("UI Automation hit test", error))?;
		Ok(element.into())
	}

	pub(super) fn get_focused_element(&self) -> CoreResult<UIElement> {
		// SAFETY: the client owns the call.
		let element = unsafe { self.inner.GetFocusedElement() }
			.map_err(|error| read_error("UI Automation focused-element read", error))?;
		Ok(element.into())
	}

	pub(super) fn get_raw_view_walker(&self) -> CoreResult<UITreeWalker> {
		// SAFETY: the client owns the call.
		unsafe { self.inner.RawViewWalker() }
			.map(Into::into)
			.map_err(|error| read_error("UI Automation raw-view walker creation", error))
	}

	pub(super) fn get_control_view_walker(&self) -> CoreResult<UITreeWalker> {
		// SAFETY: the client owns the call.
		unsafe { self.inner.ControlViewWalker() }
			.map(Into::into)
			.map_err(|error| read_error("UI Automation control-view walker creation", error))
	}

	pub(super) fn compare_elements(
		&self,
		first: &UIElement,
		second: &UIElement,
	) -> CoreResult<bool> {
		// SAFETY: both elements come from this thread's UIA client.
		unsafe { self.inner.CompareElements(first, second) }
			.map(|same| same.as_bool())
			.map_err(|error| read_error("UI Automation element comparison", error))
	}

	#[cfg(test)]
	fn configured_timeouts(&self) -> CoreResult<(u32, u32)> {
		// SAFETY: getters only read scalars from this live client.
		unsafe {
			Ok((
				self
					.inner
					.ConnectionTimeout()
					.map_err(|error| read_error("UI Automation timeout read", error))?,
				self
					.inner
					.TransactionTimeout()
					.map_err(|error| read_error("UI Automation timeout read", error))?,
			))
		}
	}
}

/// Refuses, before any UIA call, when the known window `hwnd` is gone or its
/// thread does not answer a no-op message in [`WINDOW_PROBE_TIMEOUT_MS`]. A
/// UIPI refusal is not a hang: UIA's own bounded timeout stays in force for
/// windows this process may not message.
pub(super) fn ensure_window_responds(hwnd: SysHwnd) -> CoreResult<()> {
	// SAFETY: IsWindow only inspects the opaque handle.
	if unsafe { windows_sys::Win32::UI::WindowsAndMessaging::IsWindow(hwnd) } == 0 {
		return Err(DesktopError::window_not_found(format!(
			"window {} no longer exists",
			hwnd.expose_provenance()
		)));
	}
	let mut result = 0;
	// SAFETY: WM_NULL carries no data and has no window side effects; the
	// output value is writable for the advertised timeout.
	let responded = unsafe {
		SendMessageTimeoutW(
			hwnd,
			WM_NULL,
			0,
			0,
			SMTO_ABORTIFHUNG | SMTO_BLOCK | SMTO_ERRORONEXIT,
			WINDOW_PROBE_TIMEOUT_MS,
			&mut result,
		)
	} != 0;
	if responded {
		return Ok(());
	}
	// SAFETY: GetLastError reads this thread's last error immediately after
	// the failed call.
	let error = unsafe { GetLastError() };
	match error {
		// UIPI refused the probe, or the window belongs to a higher integrity
		// level; UIA may still reach it through its own permission path.
		ERROR_ACCESS_DENIED => Ok(()),
		ERROR_INVALID_WINDOW_HANDLE => Err(DesktopError::window_not_found(format!(
			"window {} no longer exists",
			hwnd.expose_provenance()
		))),
		_ => Err(DesktopError::timeout(format!(
			"window {} did not answer a liveness probe within {WINDOW_PROBE_TIMEOUT_MS} ms; UI \
			 Automation was not called",
			hwnd.expose_provenance()
		))),
	}
}

#[cfg(test)]
mod tests {
	use super::*;
	use crate::desktop::error::ErrorCode;

	#[test]
	fn timeout_hresults_are_classified_without_touching_a_provider() {
		for code in [UIA_E_TIMEOUT, ERROR_TIMEOUT] {
			assert!(is_timeout_code(code), "{code:#x}");
			let error = uiautomation::Error::from(HRESULT(code));
			assert!(is_timeout(&error), "{code:#x}");
			assert_eq!(read_error("test read", error).code, ErrorCode::Timeout);
		}
		let failure = uiautomation::Error::from(HRESULT(0x8000_4005_u32 as i32));
		assert!(!is_timeout(&failure));
		assert_eq!(read_error("test read", failure).code, ErrorCode::AxFailed);
	}

	#[test]
	fn a_timeout_after_dispatch_is_unconfirmed_not_retryable() {
		let error = uiautomation::Error::from(HRESULT(UIA_E_TIMEOUT));
		let mapped = dispatch_error("test action", error);
		assert_eq!(mapped.code, ErrorCode::AxUnconfirmed);
		assert!(mapped.message.contains("may already have taken effect"));
	}

	#[test]
	fn an_absent_pattern_stays_absent_but_a_timeout_propagates() {
		assert!(
			optional::<()>(Err(uiautomation::Error::from(HRESULT(0x8000_4005_u32 as i32))), "test")
				.unwrap()
				.is_none()
		);
		let error = optional::<()>(Err(uiautomation::Error::from(HRESULT(UIA_E_TIMEOUT))), "test")
			.unwrap_err();
		assert_eq!(error.code, ErrorCode::Timeout);
	}

	/// Creating the client needs no desktop window or TCC grant; this proves
	/// the timeouts are accepted and read back. Provider timeouts themselves
	/// still need an interactive Windows VM.
	#[test]
	fn bounded_client_applies_connection_and_transaction_timeouts() {
		let automation = Automation::new().expect("CUIAutomation8 must be available on Windows 8+");
		assert_eq!(
			automation.configured_timeouts().unwrap(),
			(UIA_CONNECTION_TIMEOUT_MS, UIA_TRANSACTION_TIMEOUT_MS)
		);
	}

	#[test]
	fn one_bounded_client_is_reused_on_the_thread() {
		let first = Automation::new().unwrap();
		let second = Automation::new().unwrap();
		assert_eq!(first.inner, second.inner);
	}
}
