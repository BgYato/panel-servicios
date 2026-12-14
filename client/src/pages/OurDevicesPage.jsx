import OurDevicesCard from '../components/OurDevicesCard.jsx';
import { ErrorState, Loading, PageHeader } from '../components/ui.jsx';
import { useResource } from '../hooks/useResource.js';

export default function OurDevicesPage() {
  const { data, error, loading, reload } = useResource('/overview', { interval: 15_000 });

  if (loading && !data) return <Loading />;
  if (error && !data) return <ErrorState error={error} onRetry={reload} />;

  return (
    <>
      <PageHeader title="OurDevices" description="Estado y actividad reciente de los dispositivos." />
      <OurDevicesCard stats={data.ourdevices} />
    </>
  );
}
