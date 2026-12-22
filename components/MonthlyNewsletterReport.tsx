import {nextMonth,newsletterSections,newsletterPrintSections,type MonthlyNewsletter} from '@/lib/monthly-newsletter';
export default function MonthlyNewsletterReport({value,className='',sectionIndex}:{value:MonthlyNewsletter;className?:string;sectionIndex?:number}){
 const sections=sectionIndex===undefined?newsletterSections(value):[newsletterPrintSections(value)[sectionIndex]].filter(Boolean),first=sectionIndex===undefined||sectionIndex===0;
 return <section className={`monthly-newsletter-report${sectionIndex===undefined?'':' monthly-newsletter-print'}`} aria-label="월말 안내문">
  {first&&<header><span className="newsletter-eyebrow">함께 나누는 학원 소식</span><h2>{Number(value.month.slice(5))}월 월말 안내 {(value.nextGoalsEnabled||value.bestCriteriaEnabled!==false||value.scheduleEnabled!==false)&&<small>미리 보는 {Number(nextMonth(value.month).slice(5))}월</small>}</h2><p>{[className,value.teacher?`담임 ${value.teacher}`:''].filter(Boolean).join(' · ')}</p></header>}
  <div className="newsletter-sections">{sections.map((section,index)=><section key={section.key+index} className={section.key==='bestStudents'?'newsletter-award':undefined}><h3>{section.title}</h3><p>{section.text}</p></section>)}</div>
 </section>;
}
