"use client";

import AvatarPreview from "./AvatarPreview";
import { AVATAR_LOOKS, GENDERS, resolveAvatar } from "@/lib/avatar";
import { clearBotModelOverride, setBotModelOverride, useBotModelOverrides } from "@/lib/bot-models";
import { ArrowLeft, Check, ChevronRight, Plus, RotateCcw, Trash2, Upload } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import { addModel, createAgent, deleteModel, removeAgent, removeDressCodeDay, saveAgentRank, saveDressCodeDay, saveModelRequest, saveOrganizations, saveProjectPolicy, saveRequestOptions, updateAgent, updateMasterPrompt, updateOfficeLayout } from "@/app/actions";
import { BotAvatar, Chip, PageHeader } from "@/components/ui";
import { fmtDuration, fmtMin, parseTime, planShift } from "@/lib/schedule";
import HeaderEditor from "@/components/agents/HeaderEditor";
import EnterpriseLifecycleCard from "@/components/agents/EnterpriseLifecycleCard";
import EmployeeAccessCard from "@/components/agents/EmployeeAccessCard";
import type { EmployeeAccountAdminRow } from "@/lib/employee/projection";
import DirectiveEditor from "@/components/agents/DirectiveEditor";
import type { AgentDTO, DressCodeDTO, DressCodeStyle, ModelDTO, ModelHeader, OrganizationDTO, ProjectPolicyDTO, Provider, SkillDTO, Tier, Venue, Workspace } from "@/lib/types";
import { roomWorkstationLabel, slotCount, workstationRoomKeys } from "@/lib/office-slots";
import type { OfficeLayoutConfig } from "@/lib/office-layout";
import { PROVIDERS, PROVIDER_LABEL, TIER_LABEL } from "@/lib/types";
import {
  OPENCODE_DOCS_MODELS_URL,
  OPENCODE_GO_ENDPOINT,
  OPENCODE_MODELS_LIST_URL,
  OPENCODE_PAYG_ENDPOINT,
  OPENCODE_PAYG_PRESET_MODELS,
} from "@/lib/opencode-models";
import { RANK_META, RANK_ORDER, rankLabel, type Rank } from "@/lib/hierarchy";
import { MAX_PROJECTS_PER_STAFF, MIN_PROJECTS_PER_STAFF } from "@/lib/project-policy";

const DEFAULT_USER_AGENT = "radof-ai/1.0";
const keySlotLabel = (index: number) => index === 0 ? "Primary key" : `Alternate key ${index}`;

const GROUPS: { label: string; tiers: Tier[] }[] = [
  { label: "C-level", tiers: ["c_level"] },
  { label: "Management", tiers: ["management"] },
  { label: "Employees", tiers: ["employee"] },
  { label: "Front of house", tiers: ["concierge", "security"] },
];

const OVERTIME = [0, 60, 90, 120, 180, 240];

export default function AgentsConsole({
  workspace,
  masterPrompt,
  dressCodeDays,
  directives,
  demoMode,
  today,
  initialAgentId,
  employeeAccounts = [],
  canManageEmployees = false,
}: {
  workspace: Workspace;
  masterPrompt: string;
  dressCodeDays: DressCodeDTO[];
  /** The CEO's standing directive per bot, from assistant settings. */
  directives: Record<number, string>;
  demoMode: boolean;
  today: string;
  initialAgentId?: number;
  /** Employee accounts bound to bots, for the per-bot access card. */
  employeeAccounts?: EmployeeAccountAdminRow[];
  /** True only for the linked owner-CEO; otherwise the card is read-only. */
  canManageEmployees?: boolean;
}) {
  const { agents, organizations, models, skills, connections, requestOptions, officeLayout } = workspace;
  const router = useRouter();
  const hasInitial = initialAgentId !== undefined && agents.some((a) => a.id === initialAgentId);
  const [selectedId, setSelectedId] = useState<number | null>(hasInitial ? (initialAgentId as number) : (agents[0]?.id ?? null));
  const [mobileEditing, setMobileEditing] = useState(hasInitial);
  const [creatingAgent, setCreatingAgent] = useState(false);
  const selected = agents.find((a) => a.id === selectedId) ?? agents[0] ?? null;
  const modelById = useMemo(() => new Map(models.map((m) => [m.id, m])), [models]);
  const accountByBot = useMemo(() => new Map(employeeAccounts.map((row) => [row.bot.id, row])), [employeeAccounts]);

  return (
    <div className="mx-auto w-full max-w-[1240px] px-4 py-8 sm:px-8 lg:py-12">
      <div className={mobileEditing ? "hidden lg:block" : ""}>
        <PageHeader eyebrow="CEO console" title="Agents, models and skills">
          Configure the team, rearrange office seating, schedule dress-code days, and set the shared assistant instructions. The owner-CEO is resolved from current workspace records; the shared staff login does not identify an individual person.
        </PageHeader>
      </div>

      <div className="mt-0 grid gap-6 lg:mt-8 lg:grid-cols-[minmax(0,1fr)_minmax(0,460px)]">
        <div className={`space-y-6 ${mobileEditing ? "hidden lg:block" : "mt-8 lg:mt-0"}`}>
          <section className="card p-5" aria-labelledby="floorplan-link">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 id="floorplan-link" className="font-display text-lg font-bold">3D office floor plan</h2>
                <p className="mt-1 max-w-xl text-[13px] leading-relaxed text-ink-2">
                  Rooms, doorways, windows, glass walls and furniture now live on their own page, with a live 3D
                  preview of the office as you edit.
                </p>
              </div>
              <Link href="/floorplan" className="btn btn-outline shrink-0">
                Open floor plan
              </Link>
            </div>
          </section>
          <OrganizationPlanner organizations={organizations} agents={agents} />
          <OfficeLayoutCard agents={agents} layout={officeLayout} />
          <section className="card p-5" aria-labelledby="hierarchy-link">
            <h2 id="hierarchy-link" className="font-display text-lg font-bold">Company hierarchy</h2>
            <p className="mt-1 text-[13px] leading-relaxed text-ink-2">
              Every bot sits on one ladder: CEO, CFO, CTO, COO, Director, Vice President, General Manager, Manager, Officer, Staff.
              Set a bot&apos;s level in the editor, then see the reporting tree. Meetings use the signed-in workspace operator, re-checked against the current owner-CEO record.
            </p>
            <ul className="mt-3 flex flex-wrap gap-1.5">
              {RANK_ORDER.map((key) => (
                <li key={key} className="rounded-full border border-line px-2.5 py-1 font-mono text-[11px] text-ink-2">
                  {RANK_META[key].level} · {rankLabel(key)}
                </li>
              ))}
            </ul>
            <Link href="/organization" className="btn btn-outline mt-4">
              Open the org chart
            </Link>
          </section>
          <DressCodePlanner initialDays={dressCodeDays} today={today} />
          <ProjectPolicyCard initial={workspace.projectPolicy} />
          <EnterpriseLifecycleCard workspace={workspace} demoMode={demoMode} />
          <MasterPromptCard initialPrompt={masterPrompt} />
          <section className="card p-5" aria-labelledby="connections">
            <h2 id="connections" className="font-display text-lg font-bold">
              Provider connections
            </h2>
            <p className="mt-1 text-[13px] leading-relaxed text-ink-2">
              API keys live in server environment variables and are never sent to the browser. A bot whose provider has
              no key answers through the clearly labelled local assistant.
            </p>
            <ul className="mt-4 grid gap-2.5 sm:grid-cols-2 lg:grid-cols-3">
              {PROVIDERS.map((p) => {
                const slots = requestOptions.keySlots[p] ?? [];
                const setCount = slots.filter(Boolean).length;
                return (
                  <li key={p} className="rounded-xl border border-line p-3">
                    <div className="flex items-start justify-between gap-2">
                      <p className="text-sm font-semibold">{PROVIDER_LABEL[p]}</p>
                      {connections[p] ? (
                        <Chip tone="mint" dot>
                          Connected
                        </Chip>
                      ) : (
                        <Chip tone="sun" dot>
                          No key set
                        </Chip>
                      )}
                    </div>
                    <ul className="mt-2 space-y-1">
                      {slots.map((isSet, index) => (
                        <li key={index} className="flex items-center justify-between gap-2">
                          <span className="text-[11px] text-ink-3">{keySlotLabel(index)}</span>
                          <span
                            className={`size-1.5 shrink-0 rounded-full ${isSet ? "bg-mint-500" : "bg-line-2"}`}
                            role="img"
                            aria-label={isSet ? "Key set" : "Not set"}
                            title={isSet ? "Key set on the server" : "Not set"}
                          />
                        </li>
                      ))}
                    </ul>
                    <p className="mt-2 text-[11px] leading-relaxed text-ink-3">
                      {setCount === 0
                        ? connections[p]
                          ? "Connected via fallback server key. Set slot 1 for a dedicated key."
                          : "Set the first slot to connect this provider."
                        : `${setCount} of ${slots.length} numeric slots in use. Assign a slot per model in the catalogue.`}
                    </p>
                  </li>
                );
              })}
            </ul>
            <p className="mt-3 text-[12px] leading-relaxed text-ink-3">
              Add an alternate key by setting the provider&apos;s next numbered slot in the server environment. Key values and
              environment-variable names are never shown here.
            </p>
          </section>

          <section className="card p-2 sm:p-3" aria-labelledby="roster-title">
            <div className="flex items-center justify-between gap-3 px-3 pt-3">
              <h2 id="roster-title" className="font-display text-lg font-bold">Bots roster</h2>
              <button type="button" className="btn btn-sm btn-outline" onClick={() => setCreatingAgent((value) => !value)}><Plus size={15} aria-hidden="true" />Add bot</button>
            </div>
            {creatingAgent && <NewAgentForm organizations={organizations} onCreated={(id) => {
              setCreatingAgent(false);
              setSelectedId(id);
              setMobileEditing(true);
              router.refresh();
            }} onCancel={() => setCreatingAgent(false)} />}
            {agents.length === 0 ? (
              <p className="p-3 text-sm text-ink-2">No bots have been created yet.</p>
            ) : (
              GROUPS.map((g) => {
                const list = agents.filter((a) => g.tiers.includes(a.tier));
                if (!list.length) return null;
                return (
                  <div key={g.label} className="mt-3">
                    <h3 className="eyebrow px-3">{g.label}</h3>
                    <ul className="mt-1">
                      {list.map((a) => {
                        const model = a.modelId ? modelById.get(a.modelId) : undefined;
                        const active = a.id === selectedId;
                        return (
                          <li key={a.id}>
                            <button
                              type="button"
                              onClick={() => {
                                setSelectedId(a.id);
                                setMobileEditing(true);
                                window.scrollTo({ top: 0 });
                              }}
                              aria-current={active ? "true" : undefined}
                              className={`flex min-h-[60px] w-full items-center gap-3 rounded-xl px-3 py-2 text-left transition-colors ${
                                active ? "lg:bg-mint-50 lg:ring-1 lg:ring-mint-300" : ""
                              } hover:bg-paper`}
                            >
                              <BotAvatar agent={a} size={38} />
                              <span className="min-w-0 flex-1">
                                <span className="flex items-center gap-1.5 text-[15px] font-semibold">
                                  <span className="truncate">{a.name}</span>
                                  {a.isOwner && <span className="rounded bg-[#f3e7c4] px-1.5 py-0.5 text-[10px] font-bold tracking-wide text-[#6b5210]">YOU</span>}
                                </span>
                                <span className="block truncate text-[13px] text-ink-2">
                                  <span className="font-mono text-[11px] text-ink-3">{rankLabel(a.rank)}</span> · {a.title}
                                </span>
                              </span>
                              <span className="hidden shrink-0 text-right sm:block">
                                <span className="block font-mono text-[12px] text-ink">{model?.label ?? "No model"}</span>
                                <span className="block text-[12px] text-ink-3">
                                  {a.skillIds.length} {a.skillIds.length === 1 ? "skill" : "skills"}
                                </span>
                              </span>
                              <ChevronRight size={17} className="shrink-0 text-ink-3" aria-hidden="true" />
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                );
              })
            )}
          </section>

          <ModelCatalogue models={models} agents={agents} connections={connections} keySlots={requestOptions.keySlots} defaultUserAgent={requestOptions.defaultUserAgent} />
          <UserAgentCard initialValue={requestOptions.defaultUserAgent} />
        </div>

        <div className={mobileEditing ? "" : "hidden lg:block"}>
          {selected ? (
            <div className="lg:sticky lg:top-6">
              <Editor
                key={selected.id}
                agent={selected}
                dressStyle={workspace.dressCode?.style}
                directive={directives[selected.id] ?? ""}
                models={models}
                skills={skills}
                organizations={organizations}
                connections={connections}
                employeeAccount={accountByBot.get(selected.id) ?? null}
                canManageEmployees={canManageEmployees}
                demoMode={demoMode}
                onDeleted={() => { setSelectedId(null); setMobileEditing(false); router.refresh(); }}
                onBack={() => setMobileEditing(false)}
              />
            </div>
          ) : (
            <div className="card p-6 text-sm text-ink-2">Choose a bot from the roster to configure it.</div>
          )}
        </div>
      </div>
    </div>
  );
}

/* ---------- editor ---------- */

function Editor({
  dressStyle,
  agent,
  directive,
  models,
  skills,
  organizations,
  connections,
  employeeAccount,
  canManageEmployees,
  demoMode,
  onDeleted,
  onBack,
}: {
  dressStyle?: string;
  agent: AgentDTO;
  directive: string;
  models: ModelDTO[];
  skills: SkillDTO[];
  organizations: OrganizationDTO[];
  connections: Record<Provider, boolean>;
  employeeAccount: EmployeeAccountAdminRow | null;
  canManageEmployees: boolean;
  demoMode: boolean;
  onDeleted: () => void;
  onBack: () => void;
}) {
  const router = useRouter();
  const onPost = agent.tier === "security" || agent.tier === "concierge";
  const [gender, setGender] = useState(agent.gender);
  const [avatar, setAvatar] = useState(agent.avatar);
  const [shirtColor, setShirtColor] = useState(agent.shirtColor);
  const [hairColor, setHairColor] = useState(agent.hairColor);
  const [accent, setAccent] = useState(agent.accent);
  const modelOverrides = useBotModelOverrides();
  const customModel = modelOverrides.get(agent.id);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [modelUploadError, setModelUploadError] = useState("");
  const draft = useMemo(
    () => ({ ...agent, gender, avatar, shirtColor, hairColor, accent }),
    [agent, gender, avatar, shirtColor, hairColor, accent],
  );
  const [name, setName] = useState(agent.name);
  const [department, setDepartment] = useState(agent.department);
  const [title, setTitle] = useState(agent.title);
  const [modelId, setModelId] = useState<number | null>(agent.modelId);
  const [skillIds, setSkillIds] = useState<number[]>(agent.skillIds);
  const [persona, setPersona] = useState(agent.persona);
  const [shiftStart, setShiftStart] = useState(fmtMin(agent.shiftStartMin));
  const [breakStart, setBreakStart] = useState(fmtMin(agent.breakStartMin));
  const [overtime, setOvertime] = useState(agent.overtimeMinutes);
  const [venue, setVenue] = useState<Venue>(agent.lunchVenue);
  const [breakfast, setBreakfast] = useState(agent.breakfast);
  const [smoker, setSmoker] = useState(agent.smoker);
  const [rank, setRank] = useState<Rank>(agent.rank);
  const [rankStatus, setRankStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [rankMessage, setRankMessage] = useState("");
  const [fields, setFields] = useState<Record<string, string>>({});
  const [status, setStatus] = useState<"idle" | "saving" | "saved" | "error">("idle");
  const [message, setMessage] = useState("");

  // Skill definitions are managed on their own page; here a bot only gets assignments.
  const allSkills = skills;
  const categories = useMemo(() => [...new Set(allSkills.map((s) => s.category))], [allSkills]);

  const model = models.find((m) => m.id === modelId) ?? null;
  const startMin = parseTime(shiftStart);
  const breakMin = parseTime(breakStart);
  const preview =
    startMin !== null && breakMin !== null
      ? planShift({ shiftStartMin: startMin, breakStartMin: breakMin, workMinutes: agent.workMinutes, breakMinutes: agent.breakMinutes, overtimeMinutes: overtime, breakfast })
      : null;

  const dirty =
    gender !== agent.gender || avatar !== agent.avatar ||
    shirtColor !== agent.shirtColor ||
    hairColor !== agent.hairColor ||
    accent !== agent.accent ||
    name !== agent.name ||
    rank !== agent.rank ||
    department !== agent.department ||
    title !== agent.title ||
    modelId !== agent.modelId ||
    persona !== agent.persona ||
    startMin !== agent.shiftStartMin ||
    breakMin !== agent.breakStartMin ||
    overtime !== agent.overtimeMinutes ||
    venue !== agent.lunchVenue ||
    breakfast !== agent.breakfast ||
    smoker !== agent.smoker ||
    skillIds.length !== agent.skillIds.length ||
    skillIds.some((id) => !agent.skillIds.includes(id));

  const touch = () => {
    if (status !== "saving") setStatus("idle");
  };

  function toggleSkill(id: number) {
    touch();
    setSkillIds((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));
  }

  async function save(e: FormEvent) {
    e.preventDefault();
    if (status === "saving") return;
    const next: Record<string, string> = {};
    if (name.trim().length < 2) next.name = "Use at least 2 characters for a bot name.";
    if (!organizations.some((organization) => organization.name === department)) next.department = "Choose an organization.";
    if (title.trim().length < 2) next.title = "Give this bot a role title.";
    if (!onPost) {
      if (startMin === null) next.shiftStartMin = "Enter a start time, for example 08:30.";
      if (breakMin === null) next.breakStartMin = "Enter a break time, for example 12:30.";
    }
    setFields(next);
    if (Object.keys(next).length) {
      setStatus("error");
      setMessage("Check the highlighted fields.");
      return;
    }

    setStatus("saving");
    try {
      const res = await updateAgent(agent.id, {
        gender,
        avatar,
        shirtColor,
        hairColor,
        accent,
        name,
        department,
        title,
        modelId,
        skillIds,
        persona,
        shiftStartMin: startMin ?? agent.shiftStartMin,
        breakStartMin: breakMin ?? agent.breakStartMin,
        overtimeMinutes: overtime,
        lunchVenue: venue,
        breakfast,
        smoker,
      });
      if (res.ok) {
        setStatus("saved");
        setMessage(`${agent.name} is updated.`);
        setFields({});
        router.refresh();
      } else {
        setStatus("error");
        setMessage(res.error);
        setFields(res.fields ?? {});
      }
    } catch {
      setStatus("error");
      setMessage("The changes could not be saved. Check your connection and try again.");
    }
  }

  async function applyRank() {
    if (rankStatus === "saving" || rank === agent.rank) return;
    setRankStatus("saving");
    setRankMessage("");
    try {
      const result = await saveAgentRank(agent.id, rank);
      if (result.ok) {
        setRankStatus("saved");
        setRankMessage(`${agent.name} now sits at ${rankLabel(rank)} level.`);
        router.refresh();
      } else {
        setRankStatus("error");
        setRankMessage(result.error);
      }
    } catch {
      setRankStatus("error");
      setRankMessage("The hierarchy level could not be saved. Check your connection and try again.");
    }
  }

  async function remove() {
    if (agent.isOwner || status === "saving" || !window.confirm(`Remove ${agent.name} from the bots roster?`)) return;
    setStatus("saving");
    setMessage("");
    try {
      const result = await removeAgent(agent.id);
      if (!result.ok) { setStatus("error"); setMessage(result.error); }
      else onDeleted();
    } catch {
      setStatus("error");
      setMessage("The bot could not be removed. Check your connection and try again.");
    }
  }

  const fieldErr = (key: string, id: string) =>
    fields[key] ? (
      <p id={id} className="error-text">
        {fields[key]}
      </p>
    ) : null;

  return (
    <form onSubmit={save} noValidate className="card overflow-hidden">
      <div className="flex items-center gap-3 border-b border-line p-4 sm:p-5">
        <button
          type="button"
          onClick={onBack}
          className="grid size-11 shrink-0 place-items-center rounded-xl text-ink-2 hover:bg-paper hover:text-ink lg:hidden"
          aria-label="Back to the roster"
        >
          <ArrowLeft size={19} aria-hidden="true" />
        </button>
        <BotAvatar agent={draft} size={48} />
        <div className="min-w-0 flex-1">
          <p className="eyebrow">
            {TIER_LABEL[agent.tier]}
            {agent.isOwner ? " · Owner" : ""}
          </p>
          <h2 className="truncate font-display text-2xl leading-tight font-bold">{agent.name}</h2>
        </div>
        <Link href={`/?agent=${agent.id}`} className="btn btn-sm btn-ghost hidden shrink-0 sm:inline-flex">
          See in office
        </Link>
        {!agent.isOwner && <button type="button" className="btn btn-sm btn-ghost shrink-0 text-clay-800" onClick={() => void remove()} disabled={status === "saving"} aria-label={`Remove ${agent.name}`}><Trash2 size={15} aria-hidden="true" /><span className="hidden sm:inline">Remove bot</span></button>}
      </div>

      <div className="space-y-7 p-4 sm:p-5">
        <fieldset className="card p-4">
          <legend className="label px-2">Appearance</legend>
          <div className="flex flex-wrap items-start gap-4">
            <AvatarPreview agent={draft} style={dressStyle} />
            <div className="grid min-w-[200px] flex-1 gap-3">
              <label className="label">
                Gender
                <select className="field" value={gender} onChange={(e) => { setGender(e.target.value); touch(); }}>
                  {Object.entries(GENDERS).map(([id, label]) => (
                    <option key={id} value={id}>{label}</option>
                  ))}
                </select>
              </label>
              <label className="label">
                Voxel look
                <select className="field" value={avatar} onChange={(e) => { setAvatar(e.target.value); touch(); }}>
                  <option value="">Automatic · {resolveAvatar({ ...draft, avatar: "" }).label}</option>
                  {avatar && !AVATAR_LOOKS.some((l) => l.id === avatar) && (
                    <option value={avatar}>Unavailable look — choose a replacement</option>
                  )}
                  {AVATAR_LOOKS.map((l) => (
                    <option key={l.id} value={l.id}>{l.label}</option>
                  ))}
                </select>
              </label>

              <div className="grid grid-cols-3 gap-2 pt-1">
                <label className="flex flex-col gap-1 text-[12px] font-medium text-ink-2">
                  <span>Shirt</span>
                  <span className="flex items-center gap-1.5 rounded-lg border border-line bg-surface px-1.5 py-1">
                    <input
                      type="color"
                      aria-label="Shirt colour"
                      value={shirtColor}
                      onChange={(e) => { setShirtColor(e.target.value); touch(); }}
                      className="h-6 w-7 cursor-pointer rounded border-0 bg-transparent p-0"
                    />
                    <span className="truncate font-mono text-[10px] text-ink-3">{shirtColor}</span>
                  </span>
                </label>
                <label className="flex flex-col gap-1 text-[12px] font-medium text-ink-2">
                  <span>Hair</span>
                  <span className="flex items-center gap-1.5 rounded-lg border border-line bg-surface px-1.5 py-1">
                    <input
                      type="color"
                      aria-label="Hair colour"
                      value={hairColor}
                      onChange={(e) => { setHairColor(e.target.value); touch(); }}
                      className="h-6 w-7 cursor-pointer rounded border-0 bg-transparent p-0"
                    />
                    <span className="truncate font-mono text-[10px] text-ink-3">{hairColor}</span>
                  </span>
                </label>
                <label className="flex flex-col gap-1 text-[12px] font-medium text-ink-2">
                  <span>Tie</span>
                  <span className="flex items-center gap-1.5 rounded-lg border border-line bg-surface px-1.5 py-1">
                    <input
                      type="color"
                      aria-label="Tie colour"
                      value={accent}
                      onChange={(e) => { setAccent(e.target.value); touch(); }}
                      className="h-6 w-7 cursor-pointer rounded border-0 bg-transparent p-0"
                    />
                    <span className="truncate font-mono text-[10px] text-ink-3">{accent}</span>
                  </span>
                </label>
              </div>
              {dressStyle && dressStyle !== "standard" && (
                <p className="text-[11px] text-mint-800">
                  Today&apos;s dress code ({dressStyle.replace("_", " ")}) overrides shirt colour in the 3D office.
                </p>
              )}

              <div className="border-t border-line pt-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-[12px] font-medium text-ink-2">
                    3D model:{" "}
                    <span className="font-mono text-[11px] text-ink">
                      {customModel
                        ? customModel.fileName
                        : gender === "feminine"
                          ? "voxel_bot_feminine.glb"
                          : "voxel_bot.glb"}
                    </span>
                  </span>
                  <div className="flex items-center gap-1.5">
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".glb,.gltf"
                      className="sr-only"
                      aria-label={`Upload custom GLB for ${agent.name}`}
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        e.target.value = "";
                        if (!file) return;
                        try {
                          setBotModelOverride(agent.id, file);
                          setModelUploadError("");
                        } catch (err) {
                          setModelUploadError(err instanceof Error ? err.message : "Could not load file.");
                        }
                      }}
                    />
                    <button
                      type="button"
                      className="btn btn-sm btn-outline"
                      onClick={() => fileInputRef.current?.click()}
                    >
                      <Upload size={13} aria-hidden="true" />
                      Upload .glb
                    </button>
                    {customModel && (
                      <button
                        type="button"
                        className="btn btn-sm btn-ghost"
                        onClick={() => {
                          clearBotModelOverride(agent.id);
                          setModelUploadError("");
                        }}
                      >
                        <RotateCcw size={13} aria-hidden="true" />
                        Reset
                      </button>
                    )}
                  </div>
                </div>
                <p className="mt-1 text-[11px] leading-relaxed text-ink-3">
                  Session-only in browser memory (lost on reload). Clips matching Idle, Walk, Talk and Typing play automatically; custom models scale to 1.6 m.
                </p>
                {modelUploadError && <p className="error-text mt-1">{modelUploadError}</p>}
              </div>
            </div>
          </div>
        </fieldset>
        <div>
          <label htmlFor="a-name" className="label">Bot name</label>
          <input id="a-name" className="field" maxLength={60} value={name} onChange={(event) => { setName(event.target.value); touch(); }} aria-invalid={Boolean(fields.name)} />
          {fieldErr("name", "a-name-err")}
        </div>
        <div>
          <label htmlFor="a-organization" className="label">Organization</label>
          <select id="a-organization" className="field" value={department} onChange={(event) => { setDepartment(event.target.value); touch(); }} aria-invalid={Boolean(fields.department)}>
            {organizations.map((organization) => <option key={organization.id} value={organization.name}>{organization.name}</option>)}
          </select>
          {fieldErr("department", "a-department-err")}
        </div>
        <div>
          <label htmlFor="a-rank" className="label">
            Hierarchy level
          </label>
          <select
            id="a-rank"
            className="field"
            value={rank}
            disabled={rankStatus === "saving"}
            onChange={(event) => {
              const nextRank = event.target.value as Rank;
              setRank(nextRank);
              setRankStatus("idle");
              setRankMessage("");
            }}
            aria-describedby="a-rank-help"
          >
            {RANK_ORDER.map((key) => (
              <option key={key} value={key} disabled={(key === "ceo") !== agent.isOwner}>
                {RANK_META[key].level}. {rankLabel(key)}
                {key === "ceo" && agent.isOwner ? " (owner)" : ""}
              </option>
            ))}
          </select>
          <p id="a-rank-help" className="mt-2 text-[13px] leading-relaxed text-ink-2">
            {RANK_META[rank].blurb} Bots can call a discussion with anyone at or below this level, and General Manager or
            above can summon their own team for an urgent meeting.
          </p>
          {rank !== agent.rank && (
            <div className="mt-2 flex items-center gap-2">
              <button
                type="button"
                className="btn btn-sm btn-outline"
                disabled={rankStatus === "saving"}
                onClick={() => void applyRank()}
              >
                {rankStatus === "saving" ? "Saving…" : "Apply level"}
              </button>
              <button type="button" className="btn btn-sm btn-ghost" onClick={() => { setRank(agent.rank); setRankMessage(""); }}>
                Cancel
              </button>
            </div>
          )}
          {rankMessage && (
            <p role="status" className={`mt-2 text-[12px] ${rankStatus === "error" ? "text-clay-800" : "text-ink-2"}`}>
              {rankMessage}
            </p>
          )}
        </div>
        <div>
          <label htmlFor="a-title" className="label">
            Role
          </label>
          <input
            id="a-title"
            className="field"
            maxLength={80}
            value={title}
            onChange={(e) => {
              setTitle(e.target.value);
              touch();
            }}
            aria-invalid={Boolean(fields.title)}
            aria-describedby={fields.title ? "a-title-err" : undefined}
          />
          {fieldErr("title", "a-title-err")}
        </div>

        <div>
          <label htmlFor="a-model" className="label">
            AI model
          </label>
          <select
            id="a-model"
            className="field"
            value={modelId ?? ""}
            onChange={(e) => {
              setModelId(e.target.value ? Number(e.target.value) : null);
              touch();
            }}
          >
            <option value="">No model (local assistant only)</option>
            {PROVIDERS.map((p) => {
              const list = models.filter((m) => m.provider === p);
              if (!list.length) return null;
              return (
                <optgroup key={p} label={`${PROVIDER_LABEL[p]}${connections[p] ? "" : " (no key set)"}`}>
                  {list.map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label} ({m.modelId})
                    </option>
                  ))}
                </optgroup>
              );
            })}
          </select>
          <p className="mt-2 text-[13px] leading-relaxed text-ink-2">
            {!model
              ? `${agent.name} will answer from the workspace records through the local assistant.`
              : connections[model.provider]
                ? `${PROVIDER_LABEL[model.provider]} is connected${model.keySlotIndex === null ? "" : ` via ${keySlotLabel(model.keySlotIndex)}`}, so ${agent.name} answers with ${model.label}.`
                : `${PROVIDER_LABEL[model.provider]} has no key configured for this model yet. ${agent.name} answers through the local assistant.`}
          </p>
        </div>

        <fieldset>
          <legend className="label">
            Skills <span className="font-normal text-ink-3">· {skillIds.length} assigned</span>
          </legend>
          <div className="space-y-3">
            {categories.map((cat) => (
              <div key={cat}>
                <p className="mb-1.5 text-[12px] font-medium text-ink-3">{cat}</p>
                <div className="flex flex-wrap gap-1.5">
                  {allSkills
                    .filter((s) => s.category === cat)
                    .map((s) => {
                      const on = skillIds.includes(s.id);
                      return (
                        <button
                          key={s.id}
                          type="button"
                          aria-pressed={on}
                          onClick={() => toggleSkill(s.id)}
                          className={`inline-flex min-h-9 items-center gap-1.5 rounded-full border px-3 text-[13px] font-medium transition-colors ${
                            on ? "border-ink bg-ink text-on-ink" : "border-line-2 bg-surface text-ink-2 hover:border-ink-3 hover:text-ink"
                          }`}
                        >
                          {on && <Check size={13} aria-hidden="true" />}
                          {s.name}
                        </button>
                      );
                    })}
                </div>
              </div>
            ))}
          </div>
          <p className="mt-3 flex flex-wrap items-center gap-1.5 rounded-lg border border-line bg-paper px-2.5 py-2 text-[11px] leading-relaxed text-ink-3">
            Skill names and definitions are managed once on the
            <Link href="/skills" className="font-semibold text-mint-800 hover:underline">
              Skills page
            </Link>
            , where the CEO writes what each skill means for the bot that carries it.
          </p>
        </fieldset>

        {onPost ? (
          <div className="rounded-2xl border border-line bg-paper p-4 text-sm leading-relaxed text-ink-2">
            <p className="font-semibold text-ink">Always on post</p>
            {agent.name} stays at the {agent.tier === "security" ? "front door" : "reception desk"} around the clock, so
            there is no shift to schedule.
          </div>
        ) : (
          <fieldset>
            <legend className="label">Working day</legend>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="a-start" className="mb-1.5 block text-[12px] font-medium text-ink-3">
                  Shift starts
                </label>
                <input
                  id="a-start"
                  type="time"
                  step={300}
                  className="field font-mono"
                  value={shiftStart}
                  onChange={(e) => {
                    setShiftStart(e.target.value);
                    touch();
                  }}
                  aria-invalid={Boolean(fields.shiftStartMin)}
                  aria-describedby={fields.shiftStartMin ? "a-start-err" : undefined}
                />
              </div>
              <div>
                <label htmlFor="a-break" className="mb-1.5 block text-[12px] font-medium text-ink-3">
                  Midday break starts
                </label>
                <input
                  id="a-break"
                  type="time"
                  step={300}
                  className="field font-mono"
                  value={breakStart}
                  onChange={(e) => {
                    setBreakStart(e.target.value);
                    touch();
                  }}
                  aria-invalid={Boolean(fields.breakStartMin)}
                  aria-describedby={fields.breakStartMin ? "a-break-err" : undefined}
                />
              </div>
            </div>
            {fieldErr("shiftStartMin", "a-start-err")}
            {fieldErr("breakStartMin", "a-break-err")}

            <p className="mt-3 rounded-xl bg-mint-50 px-3.5 py-3 text-[13px] leading-relaxed text-mint-900">
              {preview ? (
                <>
                  <span className="font-mono font-semibold">
                    {fmtMin(preview.start)}–{fmtMin(preview.end)}
                  </span>{" "}
                  · {fmtDuration(agent.workMinutes)} of work + {fmtDuration(agent.breakMinutes)} break (
                  {fmtMin(preview.breakStart)}–{fmtMin(preview.breakEnd)})
                  {overtime > 0 ? ` · dinner, then overtime until ${fmtMin(preview.leave)}` : ""}
                </>
              ) : (
                "Enter both times to preview the day."
              )}
            </p>

            <div className="mt-4 grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="a-ot" className="mb-1.5 block text-[12px] font-medium text-ink-3">
                  Overtime
                </label>
                <select
                  id="a-ot"
                  className="field"
                  value={overtime}
                  onChange={(e) => {
                    setOvertime(Number(e.target.value));
                    touch();
                  }}
                >
                  {OVERTIME.map((m) => (
                    <option key={m} value={m}>
                      {m === 0 ? "None" : `${fmtDuration(m)} after dinner`}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label htmlFor="a-venue" className="mb-1.5 block text-[12px] font-medium text-ink-3">
                  Lunch at
                </label>
                <select
                  id="a-venue"
                  className="field"
                  value={venue}
                  onChange={(e) => {
                    setVenue(e.target.value === "restaurant" ? "restaurant" : "cafeteria");
                    touch();
                  }}
                >
                  <option value="cafeteria">Cafeteria</option>
                  <option value="restaurant">Restaurant</option>
                </select>
              </div>
            </div>

            <div className="mt-4 space-y-1">
              {(
                [
                  ["a-breakfast", "Breakfast in the cafeteria", "Arrives 30 minutes before the shift", breakfast, setBreakfast],
                  ["a-smoker", "Smoke breaks", "Two short visits to the smoking area", smoker, setSmoker],
                ] as const
              ).map(([id, label, hint, value, set]) => (
                <label key={id} htmlFor={id} className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl px-1 py-1.5 hover:bg-paper">
                  <input
                    id={id}
                    type="checkbox"
                    className="size-5 shrink-0 accent-[#1b966b]"
                    checked={value}
                    onChange={(e) => {
                      set(e.target.checked);
                      touch();
                    }}
                  />
                  <span>
                    <span className="block text-sm font-semibold">{label}</span>
                    <span className="block text-[12px] text-ink-3">{hint}</span>
                  </span>
                </label>
              ))}
            </div>
          </fieldset>
        )}

        <DirectiveEditor agentId={agent.id} initial={directive} />

        <EmployeeAccessCard botId={agent.id} botName={agent.name} demoMode={demoMode} canManage={canManageEmployees} account={employeeAccount} />

        <div>
          <label htmlFor="a-persona" className="label">
            Instructions <span className="font-normal text-ink-3">· how this bot should behave</span>
          </label>
          <textarea
            id="a-persona"
            rows={4}
            maxLength={1200}
            className="field py-2.5 leading-relaxed"
            value={persona}
            onChange={(e) => {
              setPersona(e.target.value);
              touch();
            }}
          />
        </div>
      </div>

      <div className="sticky bottom-16 flex items-center justify-between gap-3 border-t border-line bg-surface/95 p-4 backdrop-blur-sm sm:px-5 lg:static">
        <p
          role="status"
          className={`min-w-0 text-[13px] font-medium ${status === "error" ? "text-clay-800" : status === "saved" ? "text-mint-800" : "text-ink-3"}`}
        >
          {status === "error" || status === "saved" ? message : dirty ? "Unsaved changes" : "Everything is saved"}
        </p>
        <button type="submit" className="btn btn-primary shrink-0" disabled={status === "saving" || !dirty}>
          {status === "saving" ? "Saving…" : "Save changes"}
        </button>
      </div>
    </form>
  );
}

function NewAgentForm({ organizations, onCreated, onCancel }: { organizations: OrganizationDTO[]; onCreated: (id: number) => void; onCancel: () => void }) {
  const [name, setName] = useState("");
  const [title, setTitle] = useState("");
  const [department, setDepartment] = useState(organizations[0]?.name ?? "");
  const [tier, setTier] = useState<"employee" | "management" | "c_level">("employee");
  const [gender, setGender] = useState<string>("automatic");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  async function create(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setMessage("");
    try {
      const result = await createAgent({
        name,
        title,
        department,
        tier,
        gender: gender === "automatic" ? undefined : gender,
      });
      if (!result.ok) setMessage(result.error);
      else onCreated(result.data.id);
    } catch {
      setMessage("The bot could not be created. Check your connection and try again.");
    } finally { setBusy(false); }
  }
  return <form onSubmit={create} className="mx-3 mt-3 grid gap-3 rounded-2xl border border-mint-300 bg-mint-50/40 p-4 sm:grid-cols-2">
    <label className="text-[12px] font-semibold text-ink-2">Bot name<input autoFocus className="field mt-1" maxLength={60} value={name} onChange={(event) => setName(event.target.value)} required minLength={2} /></label>
    <label className="text-[12px] font-semibold text-ink-2">Role title<input className="field mt-1" maxLength={80} value={title} onChange={(event) => setTitle(event.target.value)} required minLength={2} /></label>
    <label className="text-[12px] font-semibold text-ink-2">Organization<select className="field mt-1" value={department} onChange={(event) => setDepartment(event.target.value)} required>{organizations.map((org) => <option key={org.id} value={org.name}>{org.name}</option>)}</select></label>
    <label className="text-[12px] font-semibold text-ink-2">Staff tier<select className="field mt-1" value={tier} onChange={(event) => setTier(event.target.value as typeof tier)}><option value="employee">Employee</option><option value="management">Management</option><option value="c_level">C-level</option></select></label>
    <label className="text-[12px] font-semibold text-ink-2 sm:col-span-2">Appearance gender<select className="field mt-1" value={gender} onChange={(event) => setGender(event.target.value)}><option value="automatic">Automatic</option>{Object.entries(GENDERS).map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
    <div className="flex items-center justify-between gap-2 sm:col-span-2"><p role="status" className="text-[12px] text-clay-800">{message}</p><div className="flex gap-2"><button type="button" className="btn btn-sm btn-ghost" onClick={onCancel}>Cancel</button><button type="submit" className="btn btn-sm btn-primary" disabled={busy || organizations.length === 0}>{busy ? "Creating…" : "Create bot"}</button></div></div>
  </form>;
}

function OrganizationPlanner({ organizations: initial, agents }: { organizations: OrganizationDTO[]; agents: AgentDTO[] }) {
  const router = useRouter();
  const [organizations, setOrganizations] = useState(initial);
  const [newName, setNewName] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const dirty = JSON.stringify(organizations) !== JSON.stringify(initial);
  function addOrganization() {
    const name = newName.trim();
    if (name.length < 2 || organizations.some((org) => org.name.toLowerCase() === name.toLowerCase())) return;
    const id = typeof crypto !== "undefined" && "randomUUID" in crypto ? `org-${crypto.randomUUID()}` : `org-${Date.now()}`;
    setOrganizations((current) => [...current, { id, name, requiredBots: 1 }]);
    setNewName("");
    setMessage("");
  }
  async function save() {
    if (busy || !dirty) return;
    setBusy(true);
    setMessage("");
    try {
      const result = await saveOrganizations(organizations);
      if (!result.ok) setMessage(result.error);
      else { setMessage("Organization structure saved."); router.refresh(); }
    } catch { setMessage("The organization structure could not be saved."); }
    finally { setBusy(false); }
  }
  return <section className="card p-5" aria-labelledby="organization-plan-title">
    <div className="flex flex-wrap items-start justify-between gap-3"><div><h2 id="organization-plan-title" className="font-display text-lg font-bold">Organizations &amp; staffing plan</h2><p className="mt-1 text-[13px] leading-relaxed text-ink-2">Create or rename organizations and set the target bot headcount. Current roster size is shown separately from the planned requirement.</p></div><button type="button" className="btn btn-primary shrink-0" onClick={() => void save()} disabled={!dirty || busy}>{busy ? "Saving…" : "Save structure"}</button></div>
    <div className="mt-4 space-y-2">{organizations.map((org) => {
      const actual = agents.filter((agent) => agent.department === org.name).length;
      return <div key={org.id} className="grid gap-2 rounded-xl border border-line p-3 sm:grid-cols-[minmax(0,1fr)_130px_auto] sm:items-end">
        <label className="text-[11px] font-semibold text-ink-3">Organization<input className="field mt-1 py-2" maxLength={60} value={org.name} onChange={(event) => setOrganizations((current) => current.map((item) => item.id === org.id ? { ...item, name: event.target.value } : item))} /></label>
        <label className="text-[11px] font-semibold text-ink-3">Required bots<input type="number" min="0" max="200" step="1" className="field mt-1 py-2 font-mono" value={org.requiredBots} onChange={(event) => setOrganizations((current) => current.map((item) => item.id === org.id ? { ...item, requiredBots: Number(event.target.value) } : item))} /></label>
        <div className="flex items-center justify-between gap-2 sm:pb-2"><span className="text-[11px] text-ink-3">Current: {actual}</span><button type="button" className="btn btn-sm btn-ghost text-clay-800" disabled={actual > 0} title={actual > 0 ? "Move or remove this organization's bots first." : "Remove organization"} aria-label={`Remove ${org.name}`} onClick={() => setOrganizations((current) => current.filter((item) => item.id !== org.id))}><Trash2 size={15} aria-hidden="true" /></button></div>
      </div>;
    })}</div>
    <form className="mt-3 flex flex-wrap gap-2" onSubmit={(event) => { event.preventDefault(); addOrganization(); }}><label htmlFor="new-organization" className="sr-only">New organization name</label><input id="new-organization" className="field min-w-[180px] flex-1" maxLength={60} value={newName} onChange={(event) => setNewName(event.target.value)} placeholder="Add an organization" /><button type="submit" className="btn btn-outline" disabled={newName.trim().length < 2 || organizations.length >= 50}><Plus size={15} aria-hidden="true" />Add organization</button></form>
    <p role="status" className="mt-3 text-[12px] text-ink-2">{message || (dirty ? "Unsaved organization changes" : "Plan is up to date")}</p>
  </section>;
}

/* ---------- workspace operations ---------- */

const STAFF_ROSTER = (agents: AgentDTO[]) => agents.filter((a) => a.tier === "c_level" || a.tier === "management" || a.tier === "employee");

function OfficeLayoutCard({ agents, layout }: { agents: AgentDTO[]; layout: OfficeLayoutConfig }) {
  const router = useRouter();
  const staff = STAFF_ROSTER(agents);
  // A room's capacity is its workstation count, edited on /floorplan.
  const roomKeys = workstationRoomKeys(layout);
  const seats = Object.fromEntries(roomKeys.map((room) => [room, slotCount(layout, room)]));
  const seatRooms = roomKeys.filter((room) => seats[room] > 0);
  const [rooms, setRooms] = useState<Record<number, string>>(() => Object.fromEntries(
    staff.map((a) => [a.id, roomKeys.includes(a.room) ? a.room : (seatRooms[0] ?? "employees")]),
  ));
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const counts = roomKeys.reduce((out, room) => {
    out[room] = staff.filter((a) => rooms[a.id] === room).length;
    return out;
  }, {} as Record<string, number>);
  const over = roomKeys.filter((room) => counts[room] > seats[room]);
  const full = over.length > 0;
  const dirty = staff.some((a) => rooms[a.id] !== a.room);

  async function save() {
    if (busy || !dirty || full || !seatRooms.length) return;
    setBusy(true);
    setMessage("");
    try {
      const result = await updateOfficeLayout(staff.map((a) => ({ agentId: a.id, room: rooms[a.id] })));
      if (!result.ok) setMessage(result.error);
      else {
        setMessage("Office seating plan saved.");
        router.refresh();
      }
    } catch {
      setMessage("The seating plan could not be saved. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card p-5" aria-labelledby="office-layout-title">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="office-layout-title" className="font-display text-lg font-bold">Office layout</h2>
          <p className="mt-1 max-w-xl text-[13px] leading-relaxed text-ink-2">Move staff between rooms that have workstations. A room&apos;s capacity is the number of workstations saved on its floor plan, and a bot takes the next free one in roster order.</p>
        </div>
        <Link href="/floorplan" className="btn btn-sm btn-outline shrink-0">Add or remove workstations</Link>
      </div>
      {!seatRooms.length ? (
        <p role="alert" className="mt-4 rounded-xl bg-clay-50 px-3 py-2.5 text-[13px] text-clay-800">
          No room has a workstation, so nobody can be seated. Add workstations to a room on the floor plan first.
        </p>
      ) : (
        <div className="mt-4 space-y-2">
          {staff.map((a) => (
            <label key={a.id} className="grid grid-cols-[minmax(0,1fr)_minmax(150px,0.9fr)] items-center gap-3 rounded-xl border border-line px-3 py-2">
              <span className="min-w-0"><span className="block truncate text-sm font-semibold">{a.name}</span><span className="block truncate text-[12px] text-ink-3">{a.title}</span></span>
              <select className="field py-2 text-[13px]" aria-label={`${a.name} office zone`} value={rooms[a.id]} onChange={(e) => setRooms((current) => ({ ...current, [a.id]: e.target.value }))}>
                {seatRooms.map((room) => <option key={room} value={room}>{roomWorkstationLabel(layout, room)} · {seats[room]} {seats[room] === 1 ? "seat" : "seats"}</option>)}
              </select>
            </label>
          ))}
        </div>
      )}
      <div className="mt-3 flex flex-wrap gap-2">
        {roomKeys.map((room) => <span key={room} className={`rounded-full px-2.5 py-1 text-[11px] font-medium ${counts[room] > seats[room] ? "bg-clay-50 text-clay-800" : "bg-paper text-ink-2"}`}>{roomWorkstationLabel(layout, room)} {counts[room]}/{seats[room]}</span>)}
      </div>
      {full && <p role="alert" className="mt-2 text-[13px] text-clay-800">{over.map((room) => `There ${seats[room] === 1 ? "is 1 workstation" : `are ${seats[room]} workstations`} in ${roomWorkstationLabel(layout, room)} but this plan seats ${counts[room]} bots there.`).join(" ")} Move a bot, or add workstations on the floor plan.</p>}
      <div className="mt-4 flex items-center justify-between gap-3 border-t border-line pt-4">
        <p role="status" className="text-[13px] text-ink-2">{message || (dirty ? "Unsaved seating changes" : "Layout is up to date")}</p>
        <button type="button" className="btn btn-primary shrink-0" onClick={() => void save()} disabled={busy || !dirty || full || !seatRooms.length}>{busy ? "Saving…" : "Save layout"}</button>
      </div>
    </section>
  );
}

const DRESS_STYLES: { value: DressCodeStyle; label: string }[] = [
  { value: "standard", label: "Standard office" },
  { value: "casual", label: "Casual" },
  { value: "formal", label: "Formal" },
  { value: "team_color", label: "Company colors" },
];

function DressCodePlanner({ initialDays, today }: { initialDays: DressCodeDTO[]; today: string }) {
  const router = useRouter();
  const [days, setDays] = useState(initialDays);
  const [date, setDate] = useState(today);
  const [label, setLabel] = useState("Casual Friday");
  const [style, setStyle] = useState<DressCodeStyle>("casual");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function save(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setMessage("");
    try {
      const result = await saveDressCodeDay({ date, label, style });
      if (!result.ok) setMessage(result.error);
      else {
        setDays((current) => [...current.filter((d) => d.date !== date), { date, label: label.trim(), style }].sort((a, b) => a.date.localeCompare(b.date)));
        setMessage(`Dress code scheduled for ${date}.`);
        router.refresh();
      }
    } catch {
      setMessage("The dress code could not be saved. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  async function remove(day: DressCodeDTO) {
    if (busy) return;
    setBusy(true);
    setMessage("");
    try {
      const result = await removeDressCodeDay(day.date);
      if (!result.ok) setMessage(result.error);
      else {
        setDays((current) => current.filter((d) => d.date !== day.date));
        setMessage(`Removed dress code for ${day.date}.`);
        router.refresh();
      }
    } catch {
      setMessage("The dress code could not be removed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card p-5" aria-labelledby="dress-code-title">
      <h2 id="dress-code-title" className="font-display text-lg font-bold">Dress code calendar</h2>
      <p className="mt-1 text-[13px] leading-relaxed text-ink-2">Schedule a company-wide style for a work date. On that date the bots’ outfits update in the 3D office.</p>
      <form onSubmit={save} className="mt-4 grid gap-3 sm:grid-cols-2">
        <div><label htmlFor="dress-date" className="label">Work date</label><input id="dress-date" type="date" min={today} className="field" value={date} onChange={(e) => setDate(e.target.value)} required /></div>
        <div><label htmlFor="dress-style" className="label">Style</label><select id="dress-style" className="field" value={style} onChange={(e) => setStyle(e.target.value as DressCodeStyle)}>{DRESS_STYLES.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}</select></div>
        <div className="sm:col-span-2"><label htmlFor="dress-label" className="label">Calendar label</label><input id="dress-label" className="field" maxLength={80} value={label} onChange={(e) => setLabel(e.target.value)} placeholder="e.g. Client presentation" required /></div>
        <div className="sm:col-span-2 flex justify-end"><button type="submit" className="btn btn-primary" disabled={busy || !date || !label.trim()}>{busy ? "Saving…" : "Schedule dress code"}</button></div>
      </form>
      {days.length > 0 && <ul className="mt-4 divide-y divide-line border-t border-line">{days.map((day) => <li key={day.date} className="flex items-center gap-3 py-2.5"><span className="min-w-0 flex-1"><span className="block text-sm font-semibold">{day.label}</span><span className="block text-[12px] text-ink-3">{day.date} · {DRESS_STYLES.find((s) => s.value === day.style)?.label ?? day.style}</span></span><button type="button" className="btn btn-sm btn-ghost text-clay-800" aria-label={`Remove dress code for ${day.date}`} onClick={() => void remove(day)} disabled={busy}><Trash2 size={15} aria-hidden="true" /> Remove</button></li>)}</ul>}
      {message && <p role="status" className="mt-3 text-[13px] text-ink-2">{message}</p>}
    </section>
  );
}

/* ---------- shared assistant instructions ---------- */

function MasterPromptCard({ initialPrompt }: { initialPrompt: string }) {
  const router = useRouter();
  const [prompt, setPrompt] = useState(initialPrompt);
  const [savedPrompt, setSavedPrompt] = useState(initialPrompt);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || prompt.trim() === savedPrompt) return;
    setBusy(true);
    setMessage("");
    try {
      const result = await updateMasterPrompt(prompt);
      if (!result.ok) {
        setMessage(result.error);
      } else {
        setSavedPrompt(prompt.trim());
        setMessage("Master prompt saved.");
        router.refresh();
      }
    } catch {
      setMessage("The master prompt could not be saved. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card p-5" aria-labelledby="master-prompt-title">
      <h2 id="master-prompt-title" className="font-display text-lg font-bold">Master prompt &amp; context memory</h2>
      <p className="mt-1 text-[13px] leading-relaxed text-ink-2">
        Shared instructions apply to every bot. Chat automatically keeps a short rolling memory and sends only recent turns plus workspace records relevant to the latest question, reducing repeated prompt tokens.
      </p>
      <form onSubmit={submit} className="mt-4">
        <label htmlFor="master-prompt" className="label">Global instructions</label>
        <textarea
          id="master-prompt"
          className="field min-h-28 leading-relaxed"
          maxLength={1600}
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
        />
        <div className="mt-2 flex items-center justify-between gap-3">
          <p className="text-[12px] text-ink-3">{prompt.length}/1600 characters · used by all connected chat models</p>
          <button type="submit" className="btn btn-primary shrink-0" disabled={busy || prompt.trim() === savedPrompt}>
            {busy ? "Saving…" : "Save prompt"}
          </button>
        </div>
        {message && <p role="status" className="mt-2 text-[13px] text-ink-2">{message}</p>}
      </form>
    </section>
  );
}

/* ---------- model catalogue ---------- */

function ModelCatalogue({
  models,
  agents,
  connections,
  keySlots,
  defaultUserAgent,
}: {
  models: ModelDTO[];
  agents: AgentDTO[];
  connections: Record<Provider, boolean>;
  keySlots: Record<Provider, boolean[]>;
  defaultUserAgent: string;
}) {
  const router = useRouter();
  const [label, setLabel] = useState("");
  const [provider, setProvider] = useState<Provider>("openai");
  const [modelId, setModelId] = useState("");
  const [keySlotIndex, setKeySlotIndex] = useState<string>("");
  const [headers, setHeaders] = useState<ModelHeader[]>([]);
  const [userAgent, setUserAgent] = useState("");
  const [fields, setFields] = useState<Record<string, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [added, setAdded] = useState<string | null>(null);

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    const next: Record<string, string> = {};
    if (label.trim().length < 2) next.label = "Give the model a display name.";
    if (modelId.trim().length < 2) next.modelId = "Enter the model ID from the provider's docs.";
    setFields(next);
    setAdded(null);
    if (Object.keys(next).length) return;

    setBusy(true);
    setError(null);
    try {
      const res = await addModel({ label, provider, modelId, keySlotIndex: keySlotIndex === "" ? null : Number(keySlotIndex), userAgent, headers });
      if (res.ok) {
        setAdded(`${res.data.label} is now available to assign.`);
        setLabel("");
        setModelId("");
        setKeySlotIndex("");
        setHeaders([]);
        setUserAgent("");
        router.refresh();
      } else {
        setError(res.error);
        setFields(res.fields ?? {});
      }
    } catch {
      setError("The model could not be added. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card p-5" aria-labelledby="catalogue">
      <h2 id="catalogue" className="font-display text-lg font-bold">
        Model catalogue
      </h2>
      <p className="mt-1 text-[13px] leading-relaxed text-ink-2">
        The models you can attach to a bot. Add any model your provider account can use by its exact ID, then choose which
        API key slot, custom headers and User-Agent each model sends. Every row carries a delete control — a model that a bot
        still uses cannot be deleted until those bots are reassigned.
      </p>

      {models.length === 0 ? (
        <p className="mt-4 rounded-xl border border-dashed border-line-2 p-4 text-sm text-ink-2">
          The catalogue is empty. Add a model below to start assigning it.
        </p>
      ) : (
        <ul className="mt-4 space-y-2.5">
          {models.map((m) => (
            <ModelRow
              key={m.id}
              model={m}
              assigned={agents
                .filter((a) => a.modelId === m.id)
                .map((a) => ({ id: a.id, name: a.name }))}
              connected={connections[m.provider]}
              slots={keySlots[m.provider] ?? []}
              defaultUserAgent={defaultUserAgent}
            />
          ))}
        </ul>
      )}

      <form onSubmit={submit} noValidate className="mt-5 border-t border-line pt-5">
        <h3 className="text-sm font-semibold">Add a model</h3>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <div>
            <label htmlFor="m-label" className="label">
              Display name
            </label>
            <input
              id="m-label"
              className="field"
              maxLength={60}
              value={label}
              onChange={(e) => setLabel(e.target.value)}
              aria-invalid={Boolean(fields.label)}
              aria-describedby={fields.label ? "m-label-err" : undefined}
            />
            {fields.label && (
              <p id="m-label-err" className="error-text">
                {fields.label}
              </p>
            )}
          </div>
          <div>
            <label htmlFor="m-provider" className="label">
              Provider
            </label>
            <select
              id="m-provider"
              className="field"
              value={provider}
              onChange={(e) => {
                setProvider(e.target.value as Provider);
                setKeySlotIndex("");
              }}
            >
              {PROVIDERS.map((p) => (
                <option key={p} value={p}>
                  {PROVIDER_LABEL[p]}
                </option>
              ))}
            </select>
          </div>
          <div className="sm:col-span-2">
            <label htmlFor="m-id" className="label">
              Model ID
            </label>
            <input
              id="m-id"
              className="field font-mono"
              maxLength={100}
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              value={modelId}
              onChange={(e) => setModelId(e.target.value)}
              aria-invalid={Boolean(fields.modelId)}
              aria-describedby={fields.modelId ? "m-id-err" : "m-id-hint"}
            />
            {fields.modelId ? (
              <p id="m-id-err" className="error-text">
                {fields.modelId}
              </p>
            ) : (
              <p id="m-id-hint" className="mt-1.5 text-[12px] text-ink-3">
                Exactly as the provider lists it, with no spaces.
              </p>
            )}
          </div>
          {provider === "opencode_payg" && (
            <div className="sm:col-span-2 rounded-xl border border-line bg-paper p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-[12px] font-semibold text-ink">OpenCode Pay-as-you-go quick picks</p>
                <span className="font-mono text-[11px] text-ink-3">{OPENCODE_PAYG_ENDPOINT}</span>
              </div>
              <p className="mt-1 text-[11px] leading-relaxed text-ink-2">
                Billed from OpenCode workspace credits via the Console Inference API. Pick a paid chat model below or copy any paid ID from{" "}
                <a href={OPENCODE_MODELS_LIST_URL} target="_blank" rel="noreferrer" className="font-mono underline hover:text-ink">
                  /inference/v1/models
                </a>{" "}
                (see{" "}
                <a href={OPENCODE_DOCS_MODELS_URL} target="_blank" rel="noreferrer" className="underline hover:text-ink">
                  OpenCode docs
                </a>
                ; free-tier models return HTTP 403 outside OpenCode CLI).
              </p>
              <div className="mt-2 flex flex-wrap gap-1.5">
                {OPENCODE_PAYG_PRESET_MODELS.map((preset) => {
                  const selectedPreset = modelId === preset.modelId;
                  return (
                    <button
                      key={preset.modelId}
                      type="button"
                      onClick={() => {
                        setModelId(preset.modelId);
                        if (!label.trim() || OPENCODE_PAYG_PRESET_MODELS.some((p) => p.label === label.trim())) {
                          setLabel(preset.label);
                        }
                      }}
                      className={`rounded-lg border px-2 py-1 text-left text-[11px] transition-colors ${
                        selectedPreset
                          ? "border-mint-600 bg-mint-50 text-mint-900"
                          : "border-line bg-surface text-ink-2 hover:border-ink-3 hover:text-ink"
                      }`}
                    >
                      <span className="font-semibold">{preset.label}</span>{" "}
                      <span className="font-mono text-[10px] text-ink-3">{preset.modelId}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          {provider === "opencode" && (
            <div className="sm:col-span-2 rounded-xl border border-line bg-paper p-3">
              <p className="text-[11px] leading-relaxed text-ink-2">
                OpenCode Go subscription plan (<span className="font-mono">{OPENCODE_GO_ENDPOINT}</span>). Automatically sends{" "}
                <span className="font-mono">x-opencode-session</span> per conversation unless overridden below.
              </p>
            </div>
          )}
          <div>
            <label htmlFor="m-slot" className="label">
              API key slot
            </label>
            <select id="m-slot" className="field" value={keySlotIndex} onChange={(e) => setKeySlotIndex(e.target.value)}>
              <option value="">Provider default</option>
              {(keySlots[provider] ?? []).map((isSet, index) => (
                <option key={index} value={index}>
                  {keySlotLabel(index)} — {isSet ? "set" : "not set"}
                </option>
              ))}
            </select>
            <p className="mt-1.5 text-[12px] text-ink-3">
              Falls back to the default slot when the chosen one is empty.
            </p>
          </div>
          <div>
            <label htmlFor="m-ua" className="label">
              User-Agent override <span className="font-normal text-ink-3">optional</span>
            </label>
            <input
              id="m-ua"
              className="field font-mono text-[12px]"
              maxLength={180}
              placeholder={defaultUserAgent || DEFAULT_USER_AGENT}
              value={userAgent}
              onChange={(e) => setUserAgent(e.target.value)}
              aria-invalid={Boolean(fields.userAgent)}
            />
            {fields.userAgent && <p className="error-text">{fields.userAgent}</p>}
          </div>
          <div className="sm:col-span-2">
            <HeaderEditor idPrefix="m-new" headers={headers} onChange={setHeaders} error={fields.headers} disabled={busy} />
          </div>
        </div>
        {error && (
          <p role="alert" className="error-text">
            {error}
          </p>
        )}
        {added && (
          <p role="status" className="mt-2 text-[13px] font-medium text-mint-800">
            {added}
          </p>
        )}
        <button type="submit" className="btn btn-outline mt-4" disabled={busy}>
          <Plus size={15} aria-hidden="true" />
          {busy ? "Adding…" : "Add to catalogue"}
        </button>
      </form>
    </section>
  );
}

/** One catalogue row, expandable into its key slot, header and User-Agent settings. */
function ModelRow({
  model,
  assigned,
  connected,
  slots,
  defaultUserAgent,
}: {
  model: ModelDTO;
  /** The bots this model is attached to, so the delete block can name them and link to each. */
  assigned: { id: number; name: string }[];
  connected: boolean;
  slots: boolean[];
  defaultUserAgent: string;
}) {
  const agentCount = assigned.length;
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [keySlotIndex, setKeySlotIndex] = useState(model.keySlotIndex === null ? "" : String(model.keySlotIndex));
  const [headers, setHeaders] = useState<ModelHeader[]>(model.headers);
  const [userAgent, setUserAgent] = useState(model.userAgent);
  const [fields, setFields] = useState<Record<string, string>>({});
  const [status, setStatus] = useState<{ tone: "ok" | "err"; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmText, setConfirmText] = useState("");
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [deleting, setDeleting] = useState(false);
  const deleteRef = useRef<HTMLDivElement>(null);

  // Opened from the row's delete control: bring the confirmation into view and focus it.
  useEffect(() => {
    if (open && confirmOpen) deleteRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" });
  }, [open, confirmOpen]);

  function openDelete() {
    setOpen(true);
    setConfirmOpen(true);
    setDeleteError(null);
  }

  const activeSlot = model.keySlotIndex === null ? "Provider default" : keySlotLabel(model.keySlotIndex);

  async function save() {
    if (busy) return;
    setBusy(true);
    setStatus(null);
    setFields({});
    try {
      const res = await saveModelRequest({ id: model.id, keySlotIndex: keySlotIndex === "" ? null : Number(keySlotIndex), userAgent, headers });
      if (res.ok) {
        setStatus({ tone: "ok", text: "Request settings saved." });
        router.refresh();
      } else {
        setStatus({ tone: "err", text: res.error });
        setFields(res.fields ?? {});
      }
    } catch {
      setStatus({ tone: "err", text: "The request settings could not be saved. Check your connection and try again." });
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (deleting) return;
    setDeleting(true);
    setDeleteError(null);
    try {
      const res = await deleteModel({ id: model.id, confirm: confirmText });
      if (res.ok) {
        router.refresh();
        return;
      }
      setDeleteError(res.error);
    } catch {
      setDeleteError("The model could not be deleted. Check your connection and try again.");
    } finally {
      setDeleting(false);
    }
  }

  return (
    <li className="rounded-xl border border-line">
      <div className="flex items-center justify-between gap-3 p-3">
        <button
          type="button"
          className="min-w-0 flex-1 text-left"
          aria-expanded={open}
          onClick={() => setOpen((value) => !value)}
        >
          <p className="truncate text-sm font-semibold">{model.label}</p>
          <p className="truncate text-[12px] text-ink-3">
            {PROVIDER_LABEL[model.provider]} · <span className="font-mono">{model.modelId}</span> ·{" "}
            <span className="font-mono">{activeSlot}</span>
            {model.headers.length > 0 ? ` · ${model.headers.length} header${model.headers.length === 1 ? "" : "s"}` : ""}
          </p>
        </button>
        <div className="flex shrink-0 items-center gap-2.5">
          <span className="font-mono text-[12px] text-ink-2">
            {agentCount} {agentCount === 1 ? "bot" : "bots"}
          </span>
          <span
            className={`size-2 rounded-full ${connected ? "bg-mint-500" : "bg-sun-500"}`}
            title={connected ? "Provider connected" : "No API key set for this provider"}
            role="img"
            aria-label={connected ? "Provider connected" : "No API key set for this provider"}
          />
          <button
            type="button"
            className="btn btn-sm btn-ghost text-clay-800"
            onClick={openDelete}
            disabled={deleting}
            aria-label={`Delete ${model.label}`}
            title={
              agentCount > 0
                ? `${model.label} is assigned to ${agentCount} ${agentCount === 1 ? "bot" : "bots"} — reassign them before deleting it.`
                : `Delete ${model.label}`
            }
          >
            <Trash2 size={15} aria-hidden="true" />
          </button>
          <button type="button" className="btn btn-sm btn-outline" onClick={() => setOpen((value) => !value)}>
            {open ? "Close" : "Configure"}
          </button>
        </div>
      </div>

      {open && (
        <div className="space-y-3 border-t border-line p-3">
          <div ref={deleteRef} className="rounded-xl border border-clay-100 bg-clay-50 p-3">
            <p className="text-[12px] font-semibold text-clay-800">Delete this model</p>
            {agentCount > 0 ? (
              <>
                <p className="mt-1 text-[12px] leading-relaxed text-ink-2">
                  <span className="font-mono">{model.label}</span> is still assigned to {agentCount}{" "}
                  {agentCount === 1 ? "bot" : "bots"} — reassign them before it can be deleted.
                </p>
                <ul className="mt-2 flex flex-wrap gap-1.5">
                  {assigned.slice(0, 6).map((bot) => (
                    <li key={bot.id}>
                      <Link
                        href={`/agents?agent=${bot.id}`}
                        className="inline-flex items-center gap-1 rounded-full border border-line bg-surface px-2.5 py-1 text-[12px] font-semibold hover:border-mint-600 hover:bg-mint-50"
                      >
                        {bot.name}
                      </Link>
                    </li>
                  ))}
                  {assigned.length > 6 && (
                    <li className="px-1 py-1 text-[12px] text-ink-3">+{assigned.length - 6} more</li>
                  )}
                </ul>
              </>
            ) : confirmOpen ? (
              <div className="mt-1.5 flex flex-wrap items-end gap-2">
                <div className="min-w-[220px] flex-1">
                  <label htmlFor={`confirm-${model.id}`} className="label">
                    Type <span className="font-mono">{model.label}</span> to delete it
                  </label>
                  <input
                    id={`confirm-${model.id}`}
                    className="field"
                    value={confirmText}
                    onChange={(e) => setConfirmText(e.target.value)}
                    autoComplete="off"
                    autoFocus
                    aria-invalid={Boolean(deleteError)}
                    aria-describedby={deleteError ? `confirm-${model.id}-err` : undefined}
                    disabled={deleting}
                  />
                </div>
                <button type="button" className="btn btn-sm btn-primary" onClick={() => void remove()} disabled={deleting || !confirmText.trim()}>
                  {deleting ? "Deleting…" : "Delete model"}
                </button>
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  onClick={() => {
                    setConfirmOpen(false);
                    setConfirmText("");
                    setDeleteError(null);
                  }}
                  disabled={deleting}
                >
                  Cancel
                </button>
              </div>
            ) : (
              <button type="button" className="btn btn-sm btn-ghost text-clay-800 mt-1" onClick={() => setConfirmOpen(true)}>
                <Trash2 size={14} aria-hidden="true" />
                Delete model…
              </button>
            )}
            {deleteError && (
              <p id={`confirm-${model.id}-err`} role="alert" className="error-text">
                {deleteError}
              </p>
            )}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <label htmlFor={`slot-${model.id}`} className="label">
                API key slot
              </label>
              <select id={`slot-${model.id}`} className="field" value={keySlotIndex} onChange={(e) => setKeySlotIndex(e.target.value)}>
                <option value="">Provider default</option>
                {slots.map((isSet, index) => (
                  <option key={index} value={index}>
                    {keySlotLabel(index)} — {isSet ? "set" : "not set"}
                  </option>
                ))}
              </select>
              {fields.keySlotIndex && <p className="error-text">{fields.keySlotIndex}</p>}
            </div>
            <div>
              <label htmlFor={`ua-${model.id}`} className="label">
                User-Agent override <span className="font-normal text-ink-3">optional</span>
              </label>
              <input
                id={`ua-${model.id}`}
                className="field font-mono text-[12px]"
                maxLength={180}
                placeholder={defaultUserAgent || DEFAULT_USER_AGENT}
                value={userAgent}
                onChange={(e) => setUserAgent(e.target.value)}
                aria-invalid={Boolean(fields.userAgent)}
              />
              {fields.userAgent && <p className="error-text">{fields.userAgent}</p>}
            </div>
          </div>
          <HeaderEditor
            idPrefix={`model-${model.id}`}
            headers={headers}
            onChange={setHeaders}
            error={fields.headers}
            disabled={busy}
          />
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" className="btn btn-sm btn-primary" onClick={() => void save()} disabled={busy}>
              {busy ? "Saving…" : "Save request settings"}
            </button>
            {status && (
              <p role={status.tone === "ok" ? "status" : "alert"} className={`text-[12px] font-medium ${status.tone === "ok" ? "text-mint-800" : "text-clay-800"}`}>
                {status.text}
              </p>
            )}
          </div>

        </div>
      )}
    </li>
  );
}

/* ---------- workspace-wide User-Agent ---------- */

function UserAgentCard({ initialValue }: { initialValue: string }) {
  const router = useRouter();
  const [value, setValue] = useState(initialValue);
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function save(e: FormEvent) {
    e.preventDefault();
    if (busy) return;
    setBusy(true);
    setError(null);
    setStatus(null);
    try {
      const res = await saveRequestOptions({ defaultUserAgent: value });
      if (res.ok) {
        setStatus(value.trim() ? `Every provider call now identifies as ${value.trim()}.` : `Back to the default ${DEFAULT_USER_AGENT}.`);
        router.refresh();
      } else {
        setError(res.fields?.defaultUserAgent ?? res.error);
      }
    } catch {
      setError("The User-Agent could not be saved. Check your connection and try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card p-5" aria-labelledby="user-agent">
      <h2 id="user-agent" className="font-display text-lg font-bold">
        User-Agent
      </h2>
      <p className="mt-1 text-[13px] leading-relaxed text-ink-2">
        The default <span className="font-mono text-[12px]">user-agent</span> every provider request sends. A model can
        override it in the catalogue above.
      </p>
      <form onSubmit={save} noValidate className="mt-3">
        <label htmlFor="default-ua" className="label">
          Default User-Agent
        </label>
        <div className="flex flex-wrap items-center gap-2">
          <input
            id="default-ua"
            className="field flex-1 font-mono text-[12px]"
            maxLength={180}
            placeholder={DEFAULT_USER_AGENT}
            value={value}
            onChange={(e) => setValue(e.target.value)}
            aria-invalid={Boolean(error)}
          />
          <button type="submit" className="btn btn-outline shrink-0" disabled={busy}>
            {busy ? "Saving…" : "Save"}
          </button>
        </div>
        <p className="mt-1.5 text-[12px] text-ink-3">
          Leave blank to use <span className="font-mono">{DEFAULT_USER_AGENT}</span>. Line breaks are not allowed.
        </p>
        {error && (
          <p role="alert" className="error-text">
            {error}
          </p>
        )}
        {status && (
          <p role="status" className="mt-2 text-[13px] font-medium text-mint-800">
            {status}
          </p>
        )}
      </form>
    </section>
  );
}

/**
 * CEO setting for the project board: how many projects one bot may carry and how the
 * priority levels are reserved. The dashboard enforces the limit on every assignment.
 */
function ProjectPolicyCard({ initial }: { initial: ProjectPolicyDTO }) {
  const router = useRouter();
  const [value, setValue] = useState(String(initial.maxProjectsPerStaff));
  const [saved, setSaved] = useState(initial.maxProjectsPerStaff);
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState<{ tone: "ok" | "error"; text: string } | null>(null);
  const parsed = Number(value);
  const dirty = parsed !== saved;

  async function submit(e: FormEvent) {
    e.preventDefault();
    if (busy || !dirty) return;
    setBusy(true);
    setStatus(null);
    try {
      const result = await saveProjectPolicy({ maxProjectsPerStaff: parsed });
      if (!result.ok) {
        setStatus({ tone: "error", text: result.error });
      } else {
        setSaved(parsed);
        setStatus({ tone: "ok", text: `Each bot may now carry ${parsed} projects at once.` });
        router.refresh();
      }
    } catch {
      setStatus({ tone: "error", text: "The project policy could not be saved. Check your connection and try again." });
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="card p-5" aria-labelledby="project-policy">
      <h2 id="project-policy" className="font-display text-lg font-bold">
        Project policy
      </h2>
      <p className="mt-1 text-[13px] leading-relaxed text-ink-2">
        Projects carry the full seven-phase SDLC lifecycle and every review, report and status request is stored. A manager
        may not staff a bot on more projects than the limit below.
      </p>
      <form onSubmit={submit} noValidate className="mt-3 flex flex-wrap items-end gap-3">
        <label htmlFor="max-projects" className="min-w-32">
          <span className="mb-1 block text-[12px] font-medium text-ink-2">Projects per bot</span>
          <input
            id="max-projects"
            type="number"
            min={MIN_PROJECTS_PER_STAFF}
            max={MAX_PROJECTS_PER_STAFF}
            step={1}
            className="field w-24 tabular-nums"
            value={value}
            disabled={busy}
            onChange={(event) => setValue(event.target.value)}
          />
        </label>
        <button type="submit" className="btn btn-primary" disabled={busy || !dirty}>
          {busy ? "Saving…" : "Save limit"}
        </button>
        <span className="text-[12px] text-ink-3">
          Between {MIN_PROJECTS_PER_STAFF} and {MAX_PROJECTS_PER_STAFF}; the default is 5.
        </span>
      </form>
      <ul className="mt-3 space-y-1 text-[12px] leading-relaxed text-ink-2">
        <li>CTO: opens and removes any project, including priority level 1 and 2, and asks management for status updates.</li>
        <li>Manager, GM and VP: opens or removes priority level 3–5 or a bug fix / patch, staffs the team and moves the SDLC status.</li>
      </ul>
      {status && (
        <p role={status.tone === "error" ? "alert" : "status"} className={`mt-2 text-[13px] font-medium ${status.tone === "error" ? "text-clay-800" : "text-mint-800"}`}>
          {status.text}
        </p>
      )}
    </section>
  );
}
