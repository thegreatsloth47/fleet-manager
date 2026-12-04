"use client";

import Link from "next/link";

import { useActionState } from "react";
import { authenticate, type AuthState } from "@/modules/auth/actions";

export function AuthFields({
  submit,
}: {
  submit: (previous: AuthState, form: FormData) => Promise<AuthState>;
}) {
  const [state, action, pending] = useActionState(submit, {});
  return (
    <>
      <form action={action}>
        <p>
          <label>
            Email{" "}
            <input name="email" type="email" autoComplete="username" required />
          </label>
        </p>
        <p>
          <label>
            Password{" "}
            <input
              name="password"
              type="password"
              autoComplete="current-password"
              required
            />
          </label>
        </p>
        <button disabled={pending} name="intent" value="sign-in">
          Sign in
        </button>{" "}
        <button disabled={pending} name="intent" value="sign-up">
          Sign up
        </button>
      </form>
      <p role="status">{state.error ?? state.message}</p>
    </>
  );
}

export default function AuthForm() {
  return (
    <main>
      <h1>Sign up or sign in</h1>
      <AuthFields submit={authenticate} />
      <Link href="/organizations">Your organizations</Link>
    </main>
  );
}
