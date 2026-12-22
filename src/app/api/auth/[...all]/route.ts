// Better Auth's endpoints: /api/auth/sign-up/email, /api/auth/sign-in/email,
// /api/auth/sign-out, /api/auth/get-session, /api/auth/verify-email, and so on.
import { handleAuthRequest } from "@/lib/auth/handler";

export const GET = handleAuthRequest;
export const POST = handleAuthRequest;
