import { AuthScreen } from "@/components/app/auth-form";
export const metadata = { title: "Giriş" };
export default function Page() {
  return <AuthScreen mode="login" />;
}
