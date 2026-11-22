import React from "react";
type Props = React.ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: "primary" | "secondary" | "outline" | "success" | "danger";
  icon?: React.ReactNode;
};
export function Button({variant="secondary", icon, className="", children, ...props}: Props) {
  return <button className={`cs-button cs-button--${variant} ${className}`} {...props}>
    {icon}{children}
  </button>;
}
