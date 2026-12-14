import { NextResponse } from "next/server";

export const dynamic = "force-dynamic";

export function GET() {
  return new NextResponse(null, {
    status: 204,
    headers: {
      "Cache-Control": "no-store, no-cache, must-revalidate, max-age=0",
      "Clear-Site-Data": '"cache", "cookies", "storage"',
      Expires: "0",
      Pragma: "no-cache",
    },
  });
}
