import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";
import AcceptInvitation from "./accept-invitation";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: "Accept an invitation | FleetFalcon",
  referrer: "no-referrer",
};

export default async function AcceptInvitationPage() {
  const db = await createClient();
  const {
    data: { user },
    error,
  } = await db.auth.getUser();
  return <AcceptInvitation signedIn={Boolean(user && !error)} />;
}
