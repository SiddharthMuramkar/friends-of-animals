import { stopRequest } from "../_lib/helper-requests";
import { thisSite } from "../_lib/site";

export async function POST(request: Request) {
  return stopRequest(thisSite(), request);
}
