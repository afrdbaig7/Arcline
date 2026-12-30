import Link from "next/link";

export function Mark() {
  return (
    <svg
      viewBox="0 0 44 36"
      width="40"
      height="34"
      fill="currentColor"
      aria-hidden="true"
    >
      <path d="M0 34 19 2h9L9 34zM14 34l15.5-26L44 34H33.5l-4.3-8-4.8 8z" />
    </svg>
  );
}

export default function Logo() {
  return (
    <Link href="/" className="brand" aria-label="Arcline home">
      <Mark />
      Arcline
    </Link>
  );
}
