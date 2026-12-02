import { Suspense } from "react";
import { SignUp } from "@clerk/nextjs";

import { SignedInRedirect } from "@/components/auth/signed-in-redirect";

export default function SignupPage() {
  return (
    <Suspense>
      <SignedInRedirect />
      <SignUp />
    </Suspense>
  );
}
