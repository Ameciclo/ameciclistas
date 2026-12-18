import { Outlet, useOutletContext } from "@remix-run/react";

export default function GoogleDriveLayout() {
  const context = useOutletContext();
  return <Outlet context={context} />;
}
