import {getSupabaseAdmin} from './supabase-admin';
import {examNoticeClass,examNewsletterExcluded,monthKey,newsletterKey,selectPublishedNewsletter,classNewsletterMissing,type NewsletterStore} from './monthly-newsletter';
import type {GenericReportData} from './omr-report-types';
export async function requireMonthlyNewsletter(exam:{examType:string;examDate?:string|null;createdAt:string;classNames?:string[]},classNames:string[]){
 if(exam.examType!=='monthly')return;
 const month=monthKey(exam.examDate??exam.createdAt);
 if(!month)throw Error('월말 안내문 대상 월을 확인해 주세요.');
 const store=(await readMonthlyNewsletters(month)).value;
 if(examNewsletterExcluded(store,month,exam.classNames))return;
 classNames=classNames.map(n=>examNoticeClass(exam.classNames??[],n));
 if(!classNames.length||classNames.some(n=>!n.trim()))throw Error('월말 안내문을 확인할 수 있도록 학생별로 시험 당시 반을 지정해 주세요.');
 const missing=[...new Set(classNames.map(n=>n.trim()))].flatMap(name=>{
  const fields=classNewsletterMissing(store,month,name);
  return fields.length?[`${name}: ${fields.join(', ')}`]:[];
 });
 if(missing.length)throw Error(`월말 안내문 필수 항목을 입력해 주세요. ${missing.join(' / ')}. 월말 안내문 메뉴에서 ${month} 평가 반을 선택해 작성하거나 ‘성적표에 월말 안내문 포함’을 끄고 저장한 뒤 다시 진행해 주세요.`);
}
export async function readMonthlyNewsletters(month:string){
 const result=await getSupabaseAdmin().from('app_settings').select('value,updated_at').eq('key',newsletterKey(month)).maybeSingle();
 if(result.error)throw Error('월말 안내문을 불러오지 못했습니다.');
 return {value:(result.data?.value??{classes:{}}) as NewsletterStore,revision:result.data?.updated_at??null};
}
export async function loadReportNewsletter(report:GenericReportData,className=report.student.className??''){
 if(report.examType!=='monthly')return null;
 // Regenerating an old scorecard must not switch it to the generation month's notice.
 const result=await getSupabaseAdmin().from('exams').select('exam_date,created_at,class_names').eq('id',report.examId).single();
 if(result.error)throw Error('월말평가 안내 대상 월을 확인하지 못했습니다.');
 const month=monthKey(result.data.exam_date??result.data.created_at);if(!month)return null;
 const store=(await readMonthlyNewsletters(month)).value;
 if(examNewsletterExcluded(store,month,Array.isArray(result.data.class_names)?result.data.class_names:[]))return null;
 const original=examNoticeClass(Array.isArray(result.data.class_names)?result.data.class_names:[],className);
 return selectPublishedNewsletter(store,month,original,report.examType);
}
