import { NextResponse } from 'next/server';
import { getAuthenticatedUser } from '@/lib/auth';
import { boundedJson } from '@/lib/bounded-json';
import { queryRows } from '@/lib/db';
import { hasValidRequestOrigin } from '@/lib/security';
import { listDocuments, materialScope, saveDocument, uploadDocument, uploadSchema } from '@/lib/task-material';

export const dynamic = 'force-dynamic';

export async function GET(request:Request) {
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({error:'Unauthorized'},{status:401});
  const parsed = materialScope.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!parsed.success) return NextResponse.json({error:'Invalid browser session'},{status:400});
  const documents = await listDocuments({...parsed.data,userId:user.id});
  return documents ? NextResponse.json({documents}) : NextResponse.json({error:'Browser session not found'},{status:404});
}
export async function POST(request:Request) {
  if (!hasValidRequestOrigin(request)) return NextResponse.json({error:'Invalid request origin'},{status:403});
  const user = await getAuthenticatedUser();
  if (!user) return NextResponse.json({error:'Unauthorized'},{status:401});
  let body;
  try { body = await boundedJson(request,1_300_000); }
  catch (e) {
    const large = e instanceof Error && e.message==='Request too large';
    return NextResponse.json({error:large?'Document is too large':'Invalid document'},{status:large?413:400});
  }
  const parsed = uploadSchema.safeParse(body);
  const doc = parsed.success && uploadDocument(parsed.data);
  if (!parsed.success || !doc || !doc.success) return NextResponse.json({error:'Provide readable text within the document limits.'},{status:400});
  const saved = await saveDocument({userId:user.id,helperId:parsed.data.helperId,sessionId:parsed.data.sessionId},doc.data,queryRows);
  return saved ? NextResponse.json({document:saved}) : NextResponse.json({error:'Browser session not found'},{status:404});
}
