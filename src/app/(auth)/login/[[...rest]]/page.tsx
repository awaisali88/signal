import { Suspense } from "react";
import { SignIn } from "@clerk/nextjs";

import { SignedInRedirect } from "@/components/auth/signed-in-redirect";

export default function LoginPage() {
  return (
    <Suspense>
      <SignedInRedirect />
      <SignIn />
    </Suspense>
  );
}
