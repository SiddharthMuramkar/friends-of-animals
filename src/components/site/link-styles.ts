// Shared link looks. Plain strings with no imports, so Server and Client
// Components alike can use them.

/**
 * iOS 16-safe pressed feedback for underlined text links in light and dark
 * themes: the link-hover colour and a 3 px underline. Don't add opacity:
 * fading the text cancels the colour change in both themes.
 */
export const linkPressed = "active:text-link-hover active:decoration-3";

/** A link inside a sentence: it wraps with the words around it. */
export const textLink = `text-link underline underline-offset-2 wrap-anywhere hover:text-link-hover ${linkPressed}`;

/**
 * A text link on a line of its own, such as "Use your email instead":
 * bold, underlined and at least 44 px tall, so it is easy to tap.
 */
export const inlineLink = `inline-flex min-h-11 items-center font-semibold text-link underline decoration-2 underline-offset-4 hover:text-link-hover ${linkPressed}`;
