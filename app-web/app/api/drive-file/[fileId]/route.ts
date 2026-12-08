import { NextRequest, NextResponse } from "next/server";
import { getServerSession } from "next-auth";
import { authOptions } from "@/lib/auth";
import { downloadDriveFile } from "@/lib/drive";
import { getTeamByKey } from "@/lib/teams";
import { isServableMime } from "@/lib/fileType";
import { logError } from "@/lib/log";

/**
 * GET /api/drive-file/[fileId] — streams a Drive file's bytes through the
 * signed-in user's own token.
 *
 * Receipt images are shown inline in the review list, and Drive's own
 * thumbnail endpoint only works for files shared more broadly than these
 * are. Proxying keeps the files exactly as private as they already are:
 * the request runs as the caller, so anyone who cannot open the file in
 * Drive cannot read it here either.
 */
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ fileId: string }> }
) {
  const session = await getServerSession(authOptions);
  if (!session?.accessToken) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }
  if (!getTeamByKey(session.team?.key)) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 });
  }

  const { fileId } = await params;
  if (!/^[A-Za-z0-9_-]+$/.test(fileId)) {
    return NextResponse.json({ error: "invalid file id" }, { status: 400 });
  }

  try {
    const { buffer, mimeType } = await downloadDriveFile(session.accessToken, fileId);
    // Served from the app's own origin, so only receipt types are allowed:
    // an HTML/SVG file here would run as script in the viewer's session.
    if (!isServableMime(mimeType)) {
      return NextResponse.json({ error: "ไฟล์ชนิดนี้เปิดผ่านระบบไม่ได้ — เปิดใน Google Drive แทน" }, { status: 415 });
    }
    return new NextResponse(new Uint8Array(buffer), {
      headers: {
        "Content-Type": mimeType,
        "X-Content-Type-Options": "nosniff",
        // Images get a sandbox so nothing in the file can act as the app;
        // PDFs need the browser's viewer, which a sandbox would block.
        ...(mimeType === "application/pdf" ? {} : { "Content-Security-Policy": "sandbox; default-src 'none'" }),
        // Private: this is one user's receipt, so no shared/CDN caching.
        "Cache-Control": "private, max-age=3600",
      },
    });
  } catch (err) {
    logError(`GET /api/drive-file/${fileId} failed`, err);
    return NextResponse.json({ error: "โหลดไฟล์ไม่สำเร็จ" }, { status: 502 });
  }
}
