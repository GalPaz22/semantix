'use client'
import React, { useMemo } from 'react';
import PinnedResultsPanel from '../PinnedResultsPanel';
import SearchDemoPanel from './SearchDemoPanel';
import { useOptimizer, ResourceState } from './OptimizerContext';

// Arranging starts from the live results of one exact search; the saved arrangements are listed below it.
export default function CarmellaResultsPanel({ visible, incoming }) {
  const { request, mutate, ready, layoutVersion } = useOptimizer();
  const transport = useMemo(() => ({
    load: () => request('dashboard/merchandising'),
    save: body => mutate('dashboard/merchandising', body, 'PUT'),
    search: query => request(`dashboard/catalog?query=${encodeURIComponent(query)}`),
  }), [request, mutate]);
  if (!ready) return <ResourceState />;
  return <div className="space-y-10">
    <SearchDemoPanel visible={visible} incoming={incoming} eyebrow="CARMELLA × SEMANTIX" title="סידור תוצאות"
      subtitle="חפשו ביטוי, גררו את המוצרים לסדר הרצוי, הוסיפו או הסירו מוצרים ושמרו. הסידור חל על הביטוי המדויק בחיפוש של Semantix ומופיע בדמו. באתר הוא יופיע כשהחיפוש שלנו יופעל שם." />
    <PinnedResultsPanel title="סידורים שמורים" transport={transport} layoutVersion={layoutVersion} allowNew={false} />
  </div>;
}
