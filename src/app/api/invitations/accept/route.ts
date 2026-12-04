import { acceptInvitation } from "@/modules/organizations/people-service";
import {
  readMutation,
  respond,
} from "@/app/api/organizations/[organizationId]/vehicles/http";

export async function POST(request: Request) {
  const input = await readMutation(request);
  if (input.error) return respond(input);
  const body = input.data;
  const token =
    body && typeof body === "object" && "token" in body
      ? body.token
      : undefined;
  return respond(await acceptInvitation(token));
}
