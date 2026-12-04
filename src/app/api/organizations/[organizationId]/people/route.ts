import { changePeople } from "@/modules/organizations/people-service";
import { readMutation, respond } from "../vehicles/http";

export async function POST(
  request: Request,
  context: { params: Promise<{ organizationId: string }> },
) {
  const input = await readMutation(request);
  if (input.error) return respond(input);
  const { organizationId } = await context.params;
  return respond(await changePeople(organizationId, input.data));
}
