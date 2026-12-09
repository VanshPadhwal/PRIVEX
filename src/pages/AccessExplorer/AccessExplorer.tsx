import { useMemo } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { UserRound, Database, Lightbulb, Timer } from 'lucide-react';
import { PageHeader, Tabs } from '../../components/common/ui';
import { PersonView } from './PersonView';
import { DatabaseView } from './DatabaseView';
import { RecommendationsView } from './RecommendationsView';
import { useStore } from '../../context/AppStore';
import { generateRecommendations } from '../../services/recommendations';
import { isAssignmentActive } from '../../services/permissions';

type Tab = 'person' | 'database' | 'recommendations';
export type GrantsTab = Tab | 'temporary';

/** Tabs shared by Active Grants and its Temporary access view (its own route). */
export function GrantsTabs({ value, onChange }: { value: GrantsTab; onChange?: (t: Tab) => void }) {
  const { state, now } = useStore();
  const nav = useNavigate();
  const recCount = useMemo(() => generateRecommendations(state, now).length, [state, now]);
  const temporary = state.assignments.filter((a) => a.isTemporary && isAssignmentActive(a, now)).length;
  return (
    <Tabs
      className="mb-6"
      value={value}
      onChange={(t) => (t === 'temporary' ? nav('/temporary-access') : onChange ? onChange(t) : nav(t === 'person' ? '/access-explorer' : `/access-explorer?tab=${t}`))}
      tabs={[
        { id: 'person', label: <><UserRound className="h-4 w-4" /> By person</> },
        { id: 'database', label: <><Database className="h-4 w-4" /> By database</> },
        { id: 'temporary', label: <><Timer className="h-4 w-4" /> Temporary access</>, count: temporary },
        { id: 'recommendations', label: <><Lightbulb className="h-4 w-4" /> Least-privilege recommendations</>, count: recCount },
      ]}
    />
  );
}

export function AccessExplorer() {
  const [params, setParams] = useSearchParams();
  const tab: Tab = (params.get('tab') as Tab) || (params.get('db') ? 'database' : 'person');

  return (
    <div>
      <PageHeader
        eyebrow="Access Management"
        title="Active Grants"
        description="Who has which access and why. PRIVEX resolves direct grants, group memberships and nested roles into effective access, by person or by database."
      />
      <GrantsTabs value={tab} onChange={(t) => setParams(t === 'person' ? { tab: t, ...(params.get('person') ? { person: params.get('person')! } : {}) } : { tab: t })} />
      {tab === 'person' && <PersonView />}
      {tab === 'database' && <DatabaseView />}
      {tab === 'recommendations' && <RecommendationsView />}
    </div>
  );
}
