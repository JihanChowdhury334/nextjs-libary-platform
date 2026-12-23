import { Suspense } from "react";
import Link from "next/link";
import SignInForm from "@/components/SignInForm";

export const metadata = { title: "Sign in" };

export default function SignInPage() {
  return (
    <div className="page flex max-w-md flex-col gap-6">
      <h1 className="heading-1">Sign in</h1>
      {/* The form reads the query string, which a static page only has in the browser. */}
      <Suspense>
        <SignInForm />
      </Suspense>
      <p>
        No account yet?{" "}
        <Link href="/signup" className="link">
          Create one
        </Link>
      </p>
    </div>
  );
}
