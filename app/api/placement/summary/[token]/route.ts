import {readPlacementSnapshot} from '@/lib/placement-result-snapshot';
import {NextResponse} from 'next/server';
import {getSupabaseAdmin} from '@/lib/supabase-admin';
import {validSummarySignature} from '@/lib/placement-image-signature';
import {placementSummaryPng} from '@/lib/placement-summary';
import {isGenericReport} from '@/lib/omr-report-types';
import {PLACEMENT_PREVIEW_TOKEN,PLACEMENT_PREVIEW_REPORT,PLACEMENT_PREVIEW_SCHEDULE} from '@/lib/placement-preview';
export const runtime='nodejs';export const dynamic='force-dynamic';
export async function GET(request:Request,{params}:{params:Promise<{token:string}>}){
  const {token}=await params,url=new URL(request.url);
  const expires=Number(url.searchParams.get('expires')),signature=url.searchParams.get('signature')??'';
  if(!/^[a-f0-9-]{36}$/.test(token)||!validSummarySignature(token,expires,signature,true))return new NextResponse('Not found',{status:404});
  if(token===PLACEMENT_PREVIEW_TOKEN)return new NextResponse(new Uint8Array(placementSummaryPng(PLACEMENT_PREVIEW_REPORT,PLACEMENT_PREVIEW_SCHEDULE)),{headers:{'Content-Type':'image/png','Cache-Control':'private, no-store','X-Robots-Tag':'noindex, nofollow','Referrer-Policy':'no-referrer'}});
  let snapshot;try{snapshot=await readPlacementSnapshot(token);}catch{return new NextResponse('Temporarily unavailable',{status:503});}
  if(snapshot)return new NextResponse(new Uint8Array(placementSummaryPng(snapshot.report,snapshot.schedule)),{headers:{'Content-Type':'image/png','Cache-Control':'private, no-store','X-Robots-Tag':'noindex, nofollow','Referrer-Policy':'no-referrer'}});
  if(!validSummarySignature(token,expires,signature))return new NextResponse('Not found',{status:404});
  // Legacy URLs remain readable until their first subsequent request freezes them.
  const client=getSupabaseAdmin(),{data:row}=await client.from('placement_requests').select('report_id,preferred_schedule').eq('image_token',token).maybeSingle();if(!row)return new NextResponse('Not found',{status:404});
  const {data:report}=await client.from('student_reports').select('report_data,is_active').eq('id',row.report_id).maybeSingle();if(!report?.is_active||!isGenericReport(report.report_data))return new NextResponse('Not found',{status:404});
  return new NextResponse(new Uint8Array(placementSummaryPng(report.report_data,row.preferred_schedule)),{headers:{'Content-Type':'image/png','Cache-Control':'private, no-store','X-Robots-Tag':'noindex, nofollow','Referrer-Policy':'no-referrer'}});
}
