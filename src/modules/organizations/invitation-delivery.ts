import "server-only";

export type InvitationDelivery = (invitation: {
  email: string;
  token: string;
  expiresAt: string;
}) => Promise<"disabled" | "accepted">;

// Stage 2A never loads a provider or sends mail. A future adapter receives the
// credential only for this delivery attempt, with no persistence or logging.
export const deliverInvitation: InvitationDelivery = async () => "disabled";
