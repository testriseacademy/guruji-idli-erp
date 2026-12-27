import { redirect } from "next/navigation";
import { getSessionUser } from "@/lib/auth";

export default async function RootPage() {
  const user = await getSessionUser();
  if (user) {
    redirect(user.roleCode === "EMPLOYEE" ? "/hr" : "/dashboard");
  }
  redirect("/login");
}
