/**
 * The tabs of a page:
 *
 *   <TabNav tabs={[{ id: "active", label: "Active jobs", count: 5 }]} activeTab={activeTab} onTabChange={setActiveTab} />
 */
export function TabNav({ tabs, activeTab, onTabChange }) {
  return (
    <div className="tab-container">
      {tabs.map((tab) => (
        <button
          key={tab.id}
          className={activeTab === tab.id ? "tab-active" : "tab"}
          onClick={() => onTabChange(tab.id)}
        >
          {tab.label}
          {tab.count !== undefined && ` (${tab.count})`}
        </button>
      ))}
    </div>
  );
}
