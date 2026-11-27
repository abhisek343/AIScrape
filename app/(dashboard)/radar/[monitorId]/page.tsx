import { notFound } from 'next/navigation';
import { getMonitorDossierData } from '@/actions/radar/manage-monitors';
import MonitorDossier from '@/app/(dashboard)/radar/[monitorId]/_components/monitor-dossier';

export const dynamic = 'force-dynamic';

export default async function MonitorDossierPage({
  params,
}: {
  params: Promise<{ monitorId: string }>;
}) {
  const { monitorId } = await params;
  const monitor = await getMonitorDossierData(monitorId);
  if (!monitor) {
    notFound();
  }

  return <MonitorDossier monitor={monitor} />;
}
