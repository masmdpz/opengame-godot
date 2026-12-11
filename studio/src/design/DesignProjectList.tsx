import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Dialog } from '@base-ui/react/dialog';
import { Popover } from '@base-ui/react/popover';
import { Button } from 'open-design-ui/button';
import { RemixIcon } from '../../../packages/design-system/react/RemixIcons';
import {
  designRoutes, designScenarios, findDesignScenario,
  type DesignEditorApp, type DesignProject, type DesignScenarioId,
} from '../../../shared/design-project';
import { IconButton } from 'open-design-ui/icon-button';
import { StudioToastViewport } from '../components/StudioToastViewport';
import { useToast } from '../hooks/useToast';
import { useI18n } from '../i18n/I18n';
import { rankSearchResults } from '../../../shared/fuzzy-search';
import { designClient } from './designClient';
import { ScaledPreviewThumb } from './ScaledPreviewThumb';
import './design.css';

export function DesignProjectList({
  scenario,
  compact = false,
  onOpen,
  onCreate,
}: {
  scenario?: DesignScenarioId;
  compact?: boolean;
  onOpen: (projectId: string) => void;
  onCreate?: (projectId: string) => void;
}) {
  const { t } = useI18n();
  const toast = useToast();
  const showToast = toast.showToast;
  const [projects, setProjects] = useState<DesignProject[]>([]);
  const [editors, setEditors] = useState<DesignEditorApp[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<DesignProject | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [query, setQuery] = useState('');
  const [filterScenario, setFilterScenario] = useState<string>(scenario ?? 'all');
  const [trashed, setTrashed] = useState(false);
  const [newMenuOpen, setNewMenuOpen] = useState(false);
  const [importing, setImporting] = useState(false);
  const [renaming, setRenaming] = useState<{ id: string; original: string; draft: string } | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await designClient.listProjects({ scenario, trashed });
      if (Array.isArray(res?.projects)) setProjects(res.projects);
      setLoadError(null);
    } catch (err) {
      // Keep the failure in the reserved content area with a retry action
      // instead of falling through to a misleading empty state.
      setLoadError(err instanceof Error ? err.message : t('Could not load design projects'));
    } finally {
      setLoading(false);
    }
  }, [scenario, trashed, t]);

  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    designClient.detectEditors().then(res => { if (Array.isArray(res?.editors)) setEditors(res.editors.filter(e => e.available)); }).catch(() => {});
  }, []);

  const handleCreate = async (scen: DesignScenarioId) => {
    setNewMenuOpen(false);
    try {
      const { project } = await designClient.createProject({ scenario: scen });
      if (onCreate) onCreate(project.id); else onOpen(project.id);
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('Could not create project'), 'error', 'feedback');
    }
  };

  const handleImportFile = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;
    setImporting(true);
    try {
      const res = await designClient.importZipFile(file);
      showToast(t('Imported {count} design project(s)', { count: res.projects.length }), 'info', 'feedback');
      await load();
      if (res.projects[0]) onOpen(res.projects[0].id);
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('Could not import ZIP'), 'error', 'feedback');
    } finally {
      setImporting(false);
    }
  };

  const commitRename = async () => {
    if (!renaming) return;
    const next = renaming.draft.trim();
    const target = renaming;
    setRenaming(null);
    if (!next || next === target.original) return;
    try {
      await designClient.renameProject(target.id, next, target.original);
      showToast(t('Project renamed'), 'info', 'feedback');
      await load();
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('Could not rename project'), 'error', 'feedback');
    }
  };

  const handleDuplicate = async (project: DesignProject) => {
    try {
      await designClient.duplicateProject(project.id);
      showToast(t('Project duplicated'), 'info', 'feedback');
      await load();
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('Could not duplicate project'), 'error', 'feedback');
    }
  };

  const handleTrash = async (project: DesignProject) => {
    try {
      await designClient.trashProject(project.id);
      showToast(t('Moved to Trash'), 'info', 'feedback');
      await load();
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('Could not trash project'), 'error', 'feedback');
    }
  };

  const handleRestore = async (project: DesignProject) => {
    try {
      await designClient.restoreProject(project.id);
      showToast(t('Project restored'), 'info', 'feedback');
      await load();
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('Could not restore project'), 'error', 'feedback');
    }
  };

  const confirmDelete = async () => {
    if (!pendingDelete || deleting) return;
    setDeleting(true);
    try {
      await designClient.deleteProject(pendingDelete.id);
      setPendingDelete(null);
      showToast(t('Project permanently deleted'), 'info', 'feedback');
      await load();
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('Could not delete project'), 'error', 'feedback');
    } finally {
      setDeleting(false);
    }
  };

  const handleExport = async (project: DesignProject, format: 'zip' | 'open-design') => {
    try {
      const filename = await designClient.downloadExport(project.id, { format });
      showToast(t('Download started: {name}', { name: filename }), 'info', 'feedback');
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('Export failed'), 'error', 'feedback');
    }
  };

  const handleOpenIn = async (project: DesignProject, editor: DesignEditorApp) => {
    try {
      await designClient.openIn(project.id, editor.id);
      showToast(t('Opened in {app}', { app: editor.label }), 'info', 'feedback');
    } catch (err) {
      showToast(err instanceof Error ? err.message : t('Could not open editor'), 'error', 'feedback');
    }
  };

  const filtered = useMemo(() => {
    const byScenario = projects.filter(p => scenario || filterScenario === 'all' || p.scenario === filterScenario);
    const ranked = query.trim()
      ? rankSearchResults(byScenario, query, p => {
          const scenarioDef = findDesignScenario(p.scenario);
          return {
            id: p.id,
            title: p.title,
            subtitle: scenarioDef ? t(scenarioDef.label) : p.scenario,
            aliases: [p.scenario, scenarioDef?.label ?? ''],
          };
        }).map(r => r.item)
      : byScenario;
    return ranked.slice(0, compact ? 6 : 200);
  }, [projects, query, filterScenario, scenario, compact, t]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {!compact && (
        <div className="om-design-section-head">
          <div className="om-design-header-group">
            <input
              type="search"
              className="om-design-input"
              placeholder={t('Search design projects…')}
              aria-label={t('Search design projects…')}
              value={query}
              onChange={e => setQuery(e.target.value)}
            />
            {!scenario && (
              <div className="om-design-segmented">
                <Button type="button" size="sm" variant={filterScenario === 'all' ? 'secondary' : 'ghost'} onClick={() => setFilterScenario('all')}>{t('All')}</Button>
                {designScenarios.map(s => (
                  <Button key={s.id} type="button" size="sm" variant={filterScenario === s.id ? 'secondary' : 'ghost'} onClick={() => setFilterScenario(s.id)}>
                    {t(s.label)}
                  </Button>
                ))}
              </div>
            )}
          </div>

          <div className="om-design-header-group">
            <Button type="button" size="sm" variant={trashed ? 'secondary' : 'ghost'} icon={<RemixIcon name="delete-bin-line" size={14} />} onClick={() => setTrashed(v => !v)}>
              {trashed ? t('Viewing Trash') : t('Trash')}
            </Button>
            <input ref={fileInputRef} type="file" accept=".zip" style={{ display: 'none' }} onChange={handleImportFile} />
            <Button type="button" size="sm" variant="secondary" loading={importing} icon={<RemixIcon name="upload-2-line" size={14} />} onClick={() => fileInputRef.current?.click()}>
              {t('Import ZIP')}
            </Button>
            <Popover.Root modal={false} open={newMenuOpen} onOpenChange={setNewMenuOpen}>
              <Popover.Trigger render={
                <Button type="button" size="sm" variant="primary" icon={<RemixIcon name="add-line" size={14} />}>
                  {t('New project')}
                </Button>
              } />
              <Popover.Portal>
                <Popover.Positioner side="bottom" align="end" sideOffset={6} className="z-150">
                  <Popover.Popup className="om-design-popover">
                    {designScenarios.map(s => (
                      <Button key={s.id} type="button" size="sm" variant="ghost" icon={<RemixIcon name={s.icon} size={14} />} style={{ justifyContent: 'flex-start' }} onClick={() => void handleCreate(s.id)}>
                        {t(s.label)}
                      </Button>
                    ))}
                  </Popover.Popup>
                </Popover.Positioner>
              </Popover.Portal>
            </Popover.Root>
          </div>
        </div>
      )}

      {!loading && loadError && projects.length > 0 && (
        <div className="om-design-item-card" role="alert" style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <p className="om-design-muted" style={{ margin: 0 }}>{loadError}</p>
          <Button type="button" size="sm" variant="secondary" icon={<RemixIcon name="refresh-line" size={14} />} onClick={() => void load()}>
            {t('Retry')}
          </Button>
        </div>
      )}
      {loading ? (
        <div className="om-design-muted">{t('Loading design projects…')}</div>
      ) : loadError && projects.length === 0 ? (
        <div className="om-design-item-card" role="alert" style={{ padding: 28, alignItems: 'center', textAlign: 'center' }}>
          <RemixIcon name="error-warning-line" size={28} />
          <p className="om-design-muted" style={{ margin: 0 }}>{loadError}</p>
          <Button type="button" size="sm" variant="secondary" icon={<RemixIcon name="refresh-line" size={14} />} onClick={() => void load()}>
            {t('Retry')}
          </Button>
        </div>
      ) : filtered.length === 0 ? (
        <div className="om-design-item-card" style={{ padding: 28, alignItems: 'center', textAlign: 'center' }}>
          <p className="om-design-muted" style={{ margin: 0 }}>
            {query.trim()
              ? t("No results for '{query}'", { query: query.trim() })
              : projects.length > 0
                ? t('No design projects match this filter.')
                : trashed ? t('Trash is empty.') : t('No design projects yet. Create one, import an Open Design ZIP, or send a brief to your MCP Agent.')}
          </p>
          {query.trim() && (
            <Button type="button" size="sm" variant="secondary" onClick={() => setQuery('')}>{t('Clear search')}</Button>
          )}
        </div>
      ) : (
        <div className="om-design-grid">
          {filtered.map(project => {
            const scen = findDesignScenario(project.scenario);
            const isEditingTitle = renaming?.id === project.id;
            return (
              <article key={project.id} className="om-design-card">
                <ScaledPreviewThumb
                  src={designRoutes.raw(project.id, project.entry)}
                  title={project.title}
                  badge={scen ? t(scen.label) : project.scenario}
                />
                <div className="om-design-card-body">
                  {isEditingTitle ? (
                    <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
                      <input
                        className="om-design-input"
                        style={{ flex: 1, minWidth: 0 }}
                        autoFocus
                        value={renaming.draft}
                        onChange={e => setRenaming({ ...renaming, draft: e.target.value })}
                        onKeyDown={e => {
                          if (e.key === 'Enter') void commitRename();
                          if (e.key === 'Escape') setRenaming(null);
                        }}
                      />
                      <Button type="button" size="sm" variant="primary" onClick={() => void commitRename()}>{t('Save')}</Button>
                    </div>
                  ) : (
                    <strong className="om-design-card-title">{project.title}</strong>
                  )}
                  <span className="om-design-muted">{project.versionLabel ?? 'v1'} · {new Date(project.updatedAt).toLocaleDateString()}</span>
                  <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 6, marginTop: 'auto' }}>
                    {trashed ? (
                      <>
                        <Button type="button" size="sm" variant="secondary" onClick={() => void handleRestore(project)}>{t('Restore')}</Button>
                        <Button type="button" size="sm" variant="danger" onClick={() => setPendingDelete(project)}>{t('Delete')}</Button>
                      </>
                    ) : (
                      <>
                        <Button type="button" size="sm" variant="primary" onClick={() => onOpen(project.id)}>{t('Open')}</Button>
                        <Popover.Root modal={false}>
                          <Popover.Trigger render={<IconButton aria-label={t('Project actions')} icon={<RemixIcon name="more-line" size={16} />} />} />
                          <Popover.Portal>
                            <Popover.Positioner side="bottom" align="end" sideOffset={6} className="z-150">
                              <Popover.Popup className="om-design-popover" style={{ minWidth: 210 }}>
                                <Button type="button" size="sm" variant="ghost" style={{ justifyContent: 'flex-start' }} icon={<RemixIcon name="edit-line" size={14} />}
                                  onClick={() => setRenaming({ id: project.id, original: project.title, draft: project.title })}>
                                  {t('Rename')}
                                </Button>
                                <Button type="button" size="sm" variant="ghost" style={{ justifyContent: 'flex-start' }} icon={<RemixIcon name="file-copy-line" size={14} />} onClick={() => void handleDuplicate(project)}>
                                  {t('Duplicate')}
                                </Button>
                                <Button type="button" size="sm" variant="ghost" style={{ justifyContent: 'flex-start' }} icon={<RemixIcon name="download-2-line" size={14} />} onClick={() => void handleExport(project, 'open-design')}>
                                  {t('Export for Open Design')}
                                </Button>
                                <Button type="button" size="sm" variant="ghost" style={{ justifyContent: 'flex-start' }} icon={<RemixIcon name="download-2-line" size={14} />} onClick={() => void handleExport(project, 'zip')}>
                                  {t('Export ZIP')}
                                </Button>
                                {editors.slice(0, 3).map(ed => (
                                  <Button key={ed.id} type="button" size="sm" variant="ghost" style={{ justifyContent: 'flex-start' }} icon={<RemixIcon name={ed.icon} size={14} />} onClick={() => void handleOpenIn(project, ed)}>
                                    {t('Open in')} {ed.label}
                                  </Button>
                                ))}
                                <Button type="button" size="sm" variant="danger" style={{ justifyContent: 'flex-start' }} icon={<RemixIcon name="delete-bin-line" size={14} />} onClick={() => void handleTrash(project)}>
                                  {t('Move to Trash')}
                                </Button>
                              </Popover.Popup>
                            </Popover.Positioner>
                          </Popover.Portal>
                        </Popover.Root>
                      </>
                    )}
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
      <Dialog.Root open={Boolean(pendingDelete)} onOpenChange={open => { if (!open && !deleting) setPendingDelete(null); }}>
        <Dialog.Portal>
          <Dialog.Backdrop className="om-design-dialog-backdrop" />
          <Dialog.Popup className="om-design-dialog-popup" style={{ width: 'min(420px, 92vw)' }} aria-label={t('Delete permanently?')}>
            {pendingDelete && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
                <Dialog.Title style={{ margin: 0, fontSize: 16, fontWeight: 600 }}>{t('Delete permanently?')}</Dialog.Title>
                <p className="om-design-muted" style={{ margin: 0 }}>
                  {t('This permanently deletes “{title}” and its local files.', { title: pendingDelete.title })}
                </p>
                <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 8 }}>
                  <Button type="button" size="sm" variant="ghost" disabled={deleting} onClick={() => setPendingDelete(null)}>{t('Cancel')}</Button>
                  <Button type="button" size="sm" variant="danger" loading={deleting} onClick={() => void confirmDelete()}>{t('Delete permanently')}</Button>
                </div>
              </div>
            )}
          </Dialog.Popup>
        </Dialog.Portal>
      </Dialog.Root>
      <StudioToastViewport {...toast} />
    </div>
  );
}
