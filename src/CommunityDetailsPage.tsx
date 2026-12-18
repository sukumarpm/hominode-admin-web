import { ArrowLeft } from 'lucide-react';
import { Link, Navigate, useParams, useSearchParams } from 'react-router-dom';
import { CommercialSubscriptionPanel, type CommunityDetailTab } from './CommercialSubscriptionPanel';
import { Card, Pill } from './components';
import { titleOf, useRows } from './data';
import { status, type Session } from './models';
import { DetailFields, ModulePage } from './pages';
import { useAuth } from './session';
import { SubscriptionPaymentSettings } from './SubscriptionPaymentSettings';

const tabs: { id: CommunityDetailTab; label: string }[] = [
  { id: 'overview', label: 'Overview' },
  { id: 'subscription', label: 'Subscription' },
  { id: 'payments', label: 'Payments' },
  { id: 'renewal', label: 'Renewal' },
  { id: 'capacity', label: 'Capacity & Devices' },
];

export function CommunitiesPage() {
  const [params] = useSearchParams();
  const record = params.get('record');
  // Preserve previously shared registry detail links.
  if (record) return <Navigate replace to={'/communities/' + encodeURIComponent(record)} />;
  return <ModulePage module="communities" />;
}

export function CommunityDetailsPage() {
  const { session } = useAuth();
  const { communityId = '' } = useParams();
  if (session?.role !== 'superAdmin') return <Navigate to="/dashboard" replace />;
  return (
    <ScopedCommunityDetails
      key={session.uid + ':' + communityId}
      session={session}
      communityId={communityId}
    />
  );
}

function ScopedCommunityDetails({ session, communityId }: { session: Session; communityId: string }) {
  const resource = useRows(session, 'communities');
  const [params] = useSearchParams();
  const tab = tabs.find((item) => item.id === params.get('tab'))?.id ?? 'overview';
  const row = resource.rows.find((item) => item.id === communityId);
  const path = '/communities/' + encodeURIComponent(communityId);
  return (
    <>
      <Link className="community-back-link" to="/communities">
        <ArrowLeft size={18} /> Back to Communities
      </Link>
      {resource.loading ? (
        <Card>
          <p role="status">Loading community…</p>
        </Card>
      ) : resource.error ? (
        <Card>
          <p role="alert">{resource.error}</p>
        </Card>
      ) : !row ? (
        <Card>
          <h1>Community not found</h1>
          <p role="status">This community is no longer available in the platform registry.</p>
        </Card>
      ) : (
        <>
          <header className="page-header community-details-header">
            <div>
              <h1>{titleOf(row.data)}</h1>
              <p>{row.id}</p>
            </div>
            <Pill value={status(row.data)} />
          </header>
          <CommercialSubscriptionPanel
            communityId={row.id}
            tab={tab}
            navigation={
              <nav className="community-detail-tabs" aria-label="Community sections">
                {tabs.map((item) => (
                  <Link
                    key={item.id}
                    to={path + (item.id === 'overview' ? '' : '?tab=' + item.id)}
                    aria-current={tab === item.id ? 'page' : undefined}
                  >
                    {item.label}
                  </Link>
                ))}
              </nav>
            }
            overview={
              <>
                <h2>Community information</h2>
                <DetailFields data={row.data} />
              </>
            }
          />
        </>
      )}
    </>
  );
}

export function SubscriptionSettingsPage() {
  const { session } = useAuth();
  if (session?.role !== 'superAdmin') return <Navigate to="/dashboard" replace />;
  return <ScopedSubscriptionSettings key={session.uid} session={session} />;
}

function ScopedSubscriptionSettings({ session }: { session: Session }) {
  const resource = useRows(session, 'communities');
  // The existing read callable requires a registered community ID even for a
  // Super Admin. It returns the same platform-wide configuration for each ID.
  const communityId = resource.rows.map((row) => row.id).sort()[0];
  return (
    <>
      <header className="page-header">
        <div>
          <h1>Subscription Settings</h1>
        </div>
      </header>
      <Card className="subscription-settings-card">
        {resource.loading ? (
          <p role="status">Loading subscription settings…</p>
        ) : resource.error ? (
          <p role="alert">{resource.error}</p>
        ) : communityId ? (
          <SubscriptionPaymentSettings key={communityId} communityId={communityId} />
        ) : (
          <p role="status">Register a community before configuring subscription payment details.</p>
        )}
      </Card>
    </>
  );
}
