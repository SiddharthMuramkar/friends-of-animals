import { feedbackRequest } from "../_lib/helper-requests";
import { thisSite } from "../_lib/site";

export async function POST(request: Request) {
  return feedbackRequest(thisSite(), request);
}
