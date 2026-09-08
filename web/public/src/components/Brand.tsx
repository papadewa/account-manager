import { Link } from "../app/router";

export function Brand({ ariaLabel = "Account Manager — Home" }: { ariaLabel?: string }) {
  return <Link to="/" className="brand" aria-label={ariaLabel}>
    <img src="/app_icon.png" alt="" width="36" height="36" />
    <span>Account Manager</span>
  </Link>;
}
