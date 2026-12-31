import { after, connection } from "next/server";

import { askRequest, chatRequest, forgetRequest } from "./_lib/helper-requests";
import { thisSite } from "./_lib/site";

// The rules are in ./_lib/helper-requests.ts, the shapes in
// src/lib/helper/protocol.ts.

// The longest an answer may take: the model's own limits end it sooner
// (src/server/ports/assistant-model-loop.ts).
export const maxDuration = 800;

export async function POST(request: Request) {
  return askRequest(thisSite(), request, (work) => after(() => work));
}

export async function GET(request: Request) {
  await connection();
  return chatRequest(thisSite(), request);
}

export async function DELETE(request: Request) {
  return forgetRequest(thisSite(), request);
}
