import Link from "next/link";
import SignUpForm from "@/components/SignUpForm";

export const metadata = { title: "Create an account" };

export default function SignUpPage() {
  return (
    <div className="page flex max-w-md flex-col gap-6">
      <h1 className="heading-1">Create an account</h1>
      <p className="text-[var(--color-ink-muted)]">You need one to claim a ticket.</p>
      <SignUpForm />
      <p>
        Already have one?{" "}
        <Link href="/signin" className="link">
          Sign in
        </Link>
      </p>
    </div>
  );
}
