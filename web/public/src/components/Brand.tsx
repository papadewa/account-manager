import { Link } from "../app/router";

export function Brand() {
  return <Link to="/" className="brand" aria-label="Account Manager — Home">
    <img src="/app_icon.png" alt="" width="36" height="36" />
    <span>Account Manager</span>
  </Link>;
}
