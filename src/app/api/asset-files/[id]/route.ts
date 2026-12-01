import { prisma } from "@/lib/prisma";
import { serveDriveFile } from "@/lib/serve-drive";

// Serves a brief's source file (a .blend, an .fbx, a script) to signed-in team members.
// These are stored as application/octet-stream, so serveDriveFile always sends them as a
// download rather than rendering them.
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const ref = await prisma.assetReference.findUnique({ where: { id } });
  if (!ref?.driveFileId) return new Response("Not found", { status: 404 });
  return serveDriveFile({ driveFileId: ref.driveFileId, name: ref.label ?? "file", mimeType: ref.mimeType ?? "application/octet-stream" });
}
