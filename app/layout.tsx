import type { Metadata } from "next";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: new URL("https://invite-vending-public.vercel.app"),
  title: "AI비서 초대장 품앗이 자판기",
  description:
    "남는 초대장은 넣고, 필요한 초대장은 뽑아가세요. 뮤즈·버드·키링·피클·부이 초대장 자판기",
  openGraph: {
    title: "AI비서 초대장 품앗이 자판기",
    description:
      "남는 초대장은 넣고, 필요한 초대장은 뽑아가세요. 뮤즈·버드·키링·피클·부이 초대장 자판기",
    url: "https://invite-vending-public.vercel.app",
    siteName: "AI비서 초대장 품앗이 자판기",
    images: [{ url: "/og.jpg?v=20261220", width: 1200, height: 630, alt: "AI비서 초대장 품앗이 자판기" }],
    locale: "ko_KR",
    type: "website",
  },
  twitter: {
    card: "summary_large_image",
    title: "AI비서 초대장 품앗이 자판기",
    description:
      "남는 초대장은 넣고, 필요한 초대장은 뽑아가세요. 뮤즈·버드·키링·피클·부이 초대장 자판기",
    images: ["/og.jpg?v=20261220"],
  },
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
