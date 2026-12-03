import { z } from "zod";

/** WorkOS session IDs, including the UUID-shaped suffix used by the CI fake. */
export const workosSessionId = z.string().regex(/^session_[a-zA-Z\d-]{20,64}$/);
export const workosUserId = z.string().regex(/^user_[a-zA-Z\d-]{20,64}$/);
