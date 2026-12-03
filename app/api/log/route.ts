import { NextResponse } from "next/server";

export async function POST(request: Request) {
  try {
    const body = await request.json();
    console.error("[client]", JSON.stringify(body, null, 2));
  } catch {
    console.error("[client] received unparseable log payload");
  }
  return NextResponse.json({ ok: true });
}
