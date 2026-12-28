import { z } from "zod";

const email = z.string().trim().toLowerCase().pipe(z.email("Enter a valid email address")).pipe(z.string().max(254));
const newPassword = z.string().min(10, "Use at least 10 characters").max(200);

export const signUpInput = z.object({ name: z.string().trim().min(1, "Enter your name").max(80), email, password: newPassword });
export const signInInput = z.object({ email, password: z.string().min(1, "Enter your password").max(200) });
export const profileInput = z.object({ name: z.string().trim().min(1, "Enter your name").max(80) });
export const passwordInput = z.object({ current: z.string().min(1, "Enter your current password").max(200), next: newPassword });

export type ActivityEntry = { id: string; action: string; target: string | null; detail: string | null; ip: string | null; createdAt: string };
export type SessionEntry = { current: boolean; userAgent: string | null; createdAt: string };
