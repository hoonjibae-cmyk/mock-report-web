import MonthlyNewsletterEditor from '@/components/MonthlyNewsletterEditor';
import {getCurrentUser,hasPermission} from '@/lib/auth';
import {monthKey} from '@/lib/monthly-newsletter';
export const dynamic='force-dynamic';
export default async function MonthlyNewsletterPage(){
 const user=await getCurrentUser();if(!user||!hasPermission(user,'viewReports'))return null;
 return <main className="admin-shell"><header className="admin-header"><div><p className="eyebrow">월말평가 · 학부모 안내</p><h1>월말 안내문</h1><p className="subtle">평가 대상 월을 고르고 담당 반의 안내를 작성하세요. 시험이 여러 개여도 같은 월·같은 반에는 같은 공개 안내문이 표시됩니다.</p></div></header><MonthlyNewsletterEditor initialMonth={monthKey(new Date().toISOString())!} canEdit={hasPermission(user,'createReports')}/></main>;
}
