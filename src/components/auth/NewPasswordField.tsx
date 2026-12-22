"use client";

import type { ComponentProps } from "react";
import { PASSWORD_MAX, PASSWORD_MIN } from "@/lib/auth/rules";
import { PasswordField } from "./fields";

// For choosing a password, when signing up or resetting it.
export default function NewPasswordField({ value, ...props }: Omit<ComponentProps<typeof PasswordField>, "value" | "hint"> & {
  value: string;
}) {
  const count = value.length;
  return (
    <PasswordField
      name="password"
      autoComplete="new-password"
      required
      minLength={PASSWORD_MIN}
      maxLength={PASSWORD_MAX}
      // Tells Safari's password generator our rules.
      {...{ passwordrules: `minlength: ${PASSWORD_MIN}; maxlength: ${PASSWORD_MAX};` }}
      value={value}
      hint={
        count >= PASSWORD_MIN && count <= PASSWORD_MAX
          ? "✓ Long enough."
          : `At least ${PASSWORD_MIN} characters${count ? ` (${count} so far)` : ""}. A few unrelated words make a strong password that’s easy to remember.`
      }
      {...props}
    />
  );
}
