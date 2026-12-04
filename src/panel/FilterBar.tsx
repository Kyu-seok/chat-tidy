import { useMemo } from 'react';
import type { Chat } from '../platforms/adapter';
import { projectsOf, type ChatFilter } from '../selection/filter';

/** Title search, last-updated date range and Project include/exclude. */
export function FilterBar({
  chats,
  filter,
  onChange,
}: {
  chats: Chat[];
  filter: ChatFilter;
  onChange: (next: ChatFilter) => void;
}) {
  const set = <K extends keyof ChatFilter>(key: K, value: ChatFilter[K]) => onChange({ ...filter, [key]: value });
  const projects = useMemo(() => projectsOf(chats), [chats]);
  const toggleProject = (id: string) =>
    set(
      'projectIds',
      filter.projectIds.includes(id) ? filter.projectIds.filter((p) => p !== id) : [...filter.projectIds, id],
    );
  return (
    <div className="filters">
      <input
        type="search"
        aria-label="Search titles"
        placeholder="Search titles"
        value={filter.title}
        onChange={(e) => set('title', e.target.value)}
      />
      <div className="dates">
        <label>
          Updated after
          <input type="date" value={filter.updatedAfter} onChange={(e) => set('updatedAfter', e.target.value)} />
        </label>
        <label>
          Updated before
          <input type="date" value={filter.updatedBefore} onChange={(e) => set('updatedBefore', e.target.value)} />
        </label>
      </div>
      {projects.length > 0 && (
        <fieldset className="projects">
          <legend>Projects</legend>
          <select
            aria-label="Project filter"
            value={filter.projectMode}
            onChange={(e) => set('projectMode', e.target.value as ChatFilter['projectMode'])}
          >
            <option value="any">Any Project</option>
            <option value="include">Only these</option>
            <option value="exclude">All except these</option>
          </select>
          {projects.map((p) => (
            <label key={p.id}>
              <input
                type="checkbox"
                checked={filter.projectIds.includes(p.id)}
                onChange={() => toggleProject(p.id)}
              />
              {p.name}
            </label>
          ))}
        </fieldset>
      )}
    </div>
  );
}
