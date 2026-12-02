import { readMutation, respond } from "../vehicles/http";
import { saveOrganizationCapabilities } from "@/modules/organizations/capability-service";

export async function POST(
  request: Request,
  context: { params: Promise<{ organizationId: string }> },
) {
  const input = await readMutation(request);
  if (input.error) return respond(input);
  const { organizationId } = await context.params;
  return respond(
    await saveOrganizationCapabilities(organizationId, input.data),
  );
}
