import { Suspense } from 'react';
import { Skeleton } from '@/components/ui/skeleton';
import { getRadarDashboardData } from '@/actions/radar/manage-monitors';
import RadarDashboard from '@/app/(dashboard)/radar/_components/radar-dashboard';

export const dynamic = 'force-dynamic';

export default function RadarPage() {
  return (
    <div className="flex flex-1 flex-col h-full">
      <Suspense fallback={<Skeleton className="h-[520px] w-full" />}>
        <RadarContent />
      </Suspense>
    </div>
  );
}

async function RadarContent() {
  const data = await getRadarDashboardData();
  return <RadarDashboard initialData={data} />;
}
