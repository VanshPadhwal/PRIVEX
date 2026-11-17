import { useMemo } from 'react';
import { useSearchParams } from 'react-router-dom';
import { UserRound, Database, Lightbulb } from 'lucide-react';
import { PageHeader, Tabs } from '../../components/common/ui';
import { PersonView } from './PersonView';
import { DatabaseView } from './DatabaseView';
import { RecommendationsView } from './RecommendationsView';
import { useStore } from '../../context/AppStore';
import { generateRecommendations } from '../../services/recommendations';

type Tab = 'person' | 'database' | 'recommendations';

export function AccessExplorer() {
  const [params, setParams] = useSearchParams();
  const { state, now } = useStore();
  const tab: Tab = (params.get('tab') as Tab) || (params.get('db') ? 'database' : 'person');
  const recCount = useMemo(() => generateRecommendations(state, now).length, [state, now]);

  return (
    <div>
      <PageHeader
        eyebrow="Effective access calculation"
        title="Access Explorer"
        description="Trace every permission to its origin. PRIVEX resolves direct grants, group memberships and nested roles into effective access — person-centric or database-centric."
      />
      <Tabs
        className="mb-6"
        value={tab}
        onChange={(t) => setParams(t === 'person' ? { tab: t, ...(params.get('person') ? { person: params.get('person')! } : {}) } : { tab: t })}
        tabs={[
          { id: 'person', label: <><UserRound className="h-4 w-4" /> By person</> },
          { id: 'database', label: <><Database className="h-4 w-4" /> By database</> },
          { id: 'recommendations', label: <><Lightbulb className="h-4 w-4" /> Least-privilege recommendations</>, count: recCount },
        ]}
      />
      {tab === 'person' && <PersonView />}
      {tab === 'database' && <DatabaseView />}
      {tab === 'recommendations' && <RecommendationsView />}
    </div>
  );
}
