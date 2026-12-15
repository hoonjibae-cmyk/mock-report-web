import {getSupabaseAdmin} from './supabase-admin';
import {monthKey,newsletterKey,selectPublishedNewsletter,type NewsletterStore} from './monthly-newsletter';
import type {GenericReportData} from './omr-report-types';
export async function readMonthlyNewsletters(month:string){
 const result=await getSupabaseAdmin().from('app_settings').select('value,updated_at').eq('key',newsletterKey(month)).maybeSingle();
 if(result.error)throw Error('월말 안내문을 불러오지 못했습니다.');
 return {value:(result.data?.value??{classes:{}}) as NewsletterStore,revision:result.data?.updated_at??null};
}
export async function loadReportNewsletter(report:GenericReportData,className=report.student.className??''){
 if(report.examType!=='monthly'||!className.trim())return null;
 // Regenerating an old scorecard must not switch it to the generation month's notice.
 const result=await getSupabaseAdmin().from('exams').select('exam_date,created_at').eq('id',report.examId).single();
 if(result.error)throw Error('월말평가 안내 대상 월을 확인하지 못했습니다.');
 const month=monthKey(result.data.exam_date??result.data.created_at);if(!month)return null;
 return selectPublishedNewsletter((await readMonthlyNewsletters(month)).value,month,className,report.examType);
}
