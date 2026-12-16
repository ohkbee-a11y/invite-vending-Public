import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "초대장 품앗이 자판기",
  description:
    "남는 초대장은 넣고, 필요한 초대장은 뽑아가세요. 뮤즈·버드·키링·피클·부이 초대장 품앗이 자판기.",
};

export default function RootLayout({
  children,
}: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="ko">
      <body>{children}</body>
    </html>
  );
}
