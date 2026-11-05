/**
 * Layout-affecting typography change events.
 *
 * `ConversationVirtualList` measures row heights against the body's font and
 * keeps them in a cross-mount cache. Any surface that changes the reader's
 * output font (the Settings page) announces the change around the mutation so
 * the list can pin the row under the cursor and re-measure once.
 *
 * Studio dispatched these from its own settings store; Zeta keeps one event
 * name pair here, with `document` as the bus.
 */
export const TYPOGRAPHY_BEFORE_CHANGE = "zeta-typography-before-change";
export const TYPOGRAPHY_CHANGE = "zeta-typography-change";
