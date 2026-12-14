import "./globals.css";
import localFont from "next/font/local";
import Providers from "./providers";
import { LANGUAGE_STORAGE_KEY, SYSTEM_PREFS_KEY } from "@/i18n/resources";

const manrope = localFont({ src: "./fonts/Manrope.ttf", display: "swap", variable: "--font-manrope", weight: "200 800" });
const dariFont = localFont({ src: "./fonts/Vazirmatn.ttf", display: "swap", variable: "--font-dari", weight: "100 900" });

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" suppressHydrationWarning>
      <head>
        <script
          dangerouslySetInnerHTML={{
            __html: `(function(){var d=document.documentElement;var theme=localStorage.getItem('theme');var nextTheme=theme==='light'||theme==='dark'?theme:'dark';var rawLang='';try{rawLang=localStorage.getItem('${LANGUAGE_STORAGE_KEY}')||'';}catch(e){}if(!rawLang){try{var prefs=JSON.parse(localStorage.getItem('${SYSTEM_PREFS_KEY}')||'{}');rawLang=String(prefs.language||'');}catch(e){rawLang='';}}var normalized=String(rawLang||'').trim().toLowerCase();var nextLanguage=normalized==='dari'||normalized==='fa'||normalized==='fa-af'||normalized==='persian'?'dari':'en';var nextDir=nextLanguage==='dari'?'rtl':'ltr';d.classList.remove('light','dark');d.classList.add(nextTheme);d.lang=nextLanguage==='dari'?'fa-AF':'en';d.dir=nextDir;d.setAttribute('data-language',nextLanguage);})();`,
          }}
        />
      </head>
      <body className={`${manrope.variable} ${dariFont.variable}`} suppressHydrationWarning>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
