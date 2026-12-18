// Shared link looks. Plain strings with no imports, so Server and Client
// Components alike can use them.

/**
 * iOS 16-safe pressed feedback for text links in light and dark themes.
 */
export const linkPressed = "active:text-link-hover active:opacity-80";

/**
 * A text link on a line of its own, such as "Use your email instead":
 * bold, underlined and at least 44 px tall, so it is easy to tap.
 */
export const inlineLink = `inline-flex min-h-11 items-center font-semibold text-link underline decoration-2 underline-offset-4 hover:text-link-hover ${linkPressed}`;
