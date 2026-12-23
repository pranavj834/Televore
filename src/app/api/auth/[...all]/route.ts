// Better Auth's endpoints, such as /api/auth/sign-in/email, /api/auth/sign-out
// and /api/auth/get-session, and our own /api/auth/registration/start and /finish.
import { handleAuthRequest } from "@/lib/auth/handler";

export const GET = handleAuthRequest;
export const POST = handleAuthRequest;
