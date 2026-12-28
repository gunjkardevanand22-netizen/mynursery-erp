import React, { useEffect, useMemo, useState } from 'react';
import { CalendarDays, Check, ChevronLeft, ChevronRight, Clock3, Download, ImagePlus, ListTodo, MessageSquare, Plus, RefreshCw, X } from 'lucide-react';
import { apiFetch, exportToCsv, formatDate, getAuthToken, todayISO } from '../lib/api.ts';
import type { AuthUser } from './LoginScreen.tsx';
import type { Lang } from '../i18n/translations.ts';

type TaskStatus = 'PENDING' | 'IN_PROGRESS' | 'COMPLETED' | 'CANCELLED';
type TaskPriority = 'LOW' | 'MEDIUM' | 'HIGH' | 'CRITICAL';
type TaskType = 'WATERING' | 'SOWING' | 'TRANSPLANTING' | 'SPRAYING' | 'PACKING' | 'DISPATCH' | 'CUSTOM';
type TaskView = 'my' | 'assigned' | 'today' | 'calendar' | 'completed';

interface TaskRow {
  id: number;
  title: string;
  task_type: TaskType;
  custom_type: string;
  status: TaskStatus;
  priority: TaskPriority;
  due_date: string;
  recurrence_end_date: string | null;
  assigned_to_user_id: number | null;
  assigned_to_labour_id: number | null;
  assigned_user_name: string | null;
  assigned_labour_name: string | null;
  recurrence_rule: string;
  notes: string;
  attachment_count: number;
}

interface TaskComment {
  id: number;
  comment: string;
  created_at: string;
  author_name: string;
}

interface TaskActivity {
  id: number;
  event_type: string;
  details: string;
  created_at: string;
  actor_name: string;
}

interface TaskAttachment {
  id: number;
  file_name: string;
  mime_type: string;
  file_size: number;
  created_at: string;
}

interface TaskDetails {
  task: TaskRow & { created_by: number; recurrence_end_date: string | null };
  comments: TaskComment[];
  activity: TaskActivity[];
  attachments: TaskAttachment[];
}

interface StaffOption {
  id: number;
  name: string;
  role: string;
  is_active: number;
}

interface LabourOption {
  id: number;
  name: string;
  status: string;
}

interface TaskForm {
  title: string;
  task_type: TaskType;
  custom_type: string;
  priority: TaskPriority;
  due_date: string;
  assignee: string;
  recurrence_rule: string;
  recurrence_end_date: string;
  notes: string;
}

const initialForm = (): TaskForm => ({
  title: '',
  task_type: 'WATERING',
  custom_type: '',
  priority: 'MEDIUM',
  due_date: todayISO(),
  assignee: '',
  recurrence_rule: 'NONE',
  recurrence_end_date: '',
  notes: '',
});

const taskTypes: Array<[TaskType, string]> = [
  ['WATERING', 'Watering'],
  ['SOWING', 'Sowing'],
  ['TRANSPLANTING', 'Transplanting'],
  ['SPRAYING', 'Spraying'],
  ['PACKING', 'Packing'],
  ['DISPATCH', 'Dispatch'],
  ['CUSTOM', 'Custom task'],
];

const priorityClasses: Record<TaskPriority, string> = {
  LOW: 'bg-slate-100 text-slate-700',
  MEDIUM: 'bg-blue-50 text-blue-700',
  HIGH: 'bg-amber-50 text-amber-800',
  CRITICAL: 'bg-red-50 text-red-700',
};

const statusClasses: Record<TaskStatus, string> = {
  PENDING: 'bg-slate-100 text-slate-700',
  IN_PROGRESS: 'bg-blue-50 text-blue-700',
  COMPLETED: 'bg-green-50 text-green-700',
  CANCELLED: 'bg-red-50 text-red-700',
};

function isoDate(date: Date): string {
  return date.toISOString().slice(0, 10);
}

function monthRange(date: Date): { from: string; to: string } {
  const first = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1));
  const last = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0));
  return { from: isoDate(first), to: isoDate(last) };
}

function TaskImage({ taskId, attachment }: { taskId: number; attachment: TaskAttachment }) {
  const [url, setUrl] = useState('');
  const [error, setError] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    let objectUrl = '';
    const token = getAuthToken();
    void fetch(`/api/tasks/${taskId}/attachments/${attachment.id}`, {
      headers: token ? { Authorization: `Bearer ${token}` } : {},
      signal: controller.signal,
    }).then(async (response) => {
      if (!response.ok) throw new Error('Image could not be loaded.');
      objectUrl = URL.createObjectURL(await response.blob());
      setUrl(objectUrl);
    }).catch((loadError: unknown) => {
      if (!(loadError instanceof Error && loadError.name === 'AbortError')) setError(true);
    });
    return () => {
      controller.abort();
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [taskId, attachment.id]);

  if (error) return <p className="text-xs text-red-600">{attachment.file_name} could not be loaded.</p>;
  if (!url) return <div className="h-24 animate-pulse rounded-lg bg-slate-100" />;
  return <img src={url} alt={attachment.file_name} className="max-h-48 max-w-full rounded-lg border border-slate-200 object-contain" />;
}

export const TasksPage: React.FC<{
  user: AuthUser;
  lang: Lang;
  notify: (type: 'success' | 'error', text: string) => void;
}> = ({ user, lang, notify }) => {
  const isMr = lang === 'mr';
  const isAdmin = user.role === 'nursery_admin' || user.role === 'nursery_manager';
  const [view, setView] = useState<TaskView>('my');
  const [tasks, setTasks] = useState<TaskRow[]>([]);
  const [staff, setStaff] = useState<StaffOption[]>([]);
  const [labour, setLabour] = useState<LabourOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [month, setMonth] = useState(() => new Date());
  const [selectedDate, setSelectedDate] = useState(todayISO());
  const [details, setDetails] = useState<TaskDetails | null>(null);
  const [form, setForm] = useState<TaskForm>(initialForm);
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [comment, setComment] = useState('');
  const [uploading, setUploading] = useState(false);

  const text = (en: string, mr: string) => isMr ? mr : en;
  const loadTasks = async () => {
    setLoading(true);
    try {
      const params = new URLSearchParams({ view });
      if (view === 'calendar') {
        const range = monthRange(month);
        params.set('from', range.from);
        params.set('to', range.to);
      }
      const result = await apiFetch<{ tasks: TaskRow[] }>(`/api/tasks?${params.toString()}`);
      setTasks(result.tasks);
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'Tasks could not be loaded.');
    } finally {
      setLoading(false);
    }
  };

  const loadAssignees = async () => {
    if (!isAdmin) return;
    try {
      const [staffResult, labourResult] = await Promise.all([
        apiFetch<{ users: StaffOption[] }>('/api/users'),
        apiFetch<{ labour: LabourOption[] }>('/api/labour'),
      ]);
      setStaff(staffResult.users.filter((person) => person.is_active === 1 && ['nursery_admin', 'nursery_user'].includes(person.role)));
      setLabour(labourResult.labour.filter((person) => person.status === 'ACTIVE'));
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'Task assignees could not be loaded.');
    }
  };

  useEffect(() => {
    void loadTasks();
  }, [view, month]);

  useEffect(() => {
    void loadAssignees();
  }, [isAdmin]);

  const openDetails = async (id: number) => {
    try {
      setDetails(await apiFetch<TaskDetails>(`/api/tasks/${id}`));
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'Task details could not be loaded.');
    }
  };

  const openNewTask = () => {
    setEditingId(null);
    setForm(initialForm());
    setShowForm(true);
  };

  const openEditTask = (task: TaskRow) => {
    setEditingId(task.id);
    setForm({
      title: task.title,
      task_type: task.task_type,
      custom_type: task.custom_type,
      priority: task.priority,
      due_date: task.due_date.slice(0, 10),
      assignee: task.assigned_to_user_id ? `user:${task.assigned_to_user_id}` : task.assigned_to_labour_id ? `labour:${task.assigned_to_labour_id}` : '',
      recurrence_rule: task.recurrence_rule,
      recurrence_end_date: task.recurrence_end_date ?? '',
      notes: task.notes,
    });
    setShowForm(true);
  };

  const saveTask = async (event: React.FormEvent) => {
    event.preventDefault();
    const [assigneeType, assigneeId] = form.assignee.split(':');
    const payload = {
      title: form.title,
      task_type: form.task_type,
      custom_type: form.custom_type,
      priority: form.priority,
      due_date: form.due_date,
      recurrence_rule: form.recurrence_rule,
      recurrence_end_date: form.recurrence_end_date,
      notes: form.notes,
      assigned_to_user_id: assigneeType === 'user' ? Number(assigneeId) : null,
      assigned_to_labour_id: assigneeType === 'labour' ? Number(assigneeId) : null,
    };
    setSaving(true);
    try {
      await apiFetch(editingId ? `/api/tasks/${editingId}` : '/api/tasks', {
        method: editingId ? 'PUT' : 'POST',
        body: JSON.stringify(payload),
      });
      notify('success', text(editingId ? 'Task updated.' : 'Task assigned.', editingId ? 'काम अद्ययावत झाले.' : 'काम नेमले.'));
      setShowForm(false);
      setEditingId(null);
      await loadTasks();
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'Task could not be saved.');
    } finally {
      setSaving(false);
    }
  };

  const updateStatus = async (task: TaskRow, status: TaskStatus) => {
    try {
      const result = await apiFetch<{ next_task_id: number | null }>(`/api/tasks/${task.id}/status`, {
        method: 'PATCH',
        body: JSON.stringify({ status }),
      });
      notify('success', result.next_task_id
        ? text('Task completed and the next recurring task was created.', 'काम पूर्ण झाले आणि पुढील आवर्ती काम तयार झाले.')
        : text('Task status updated.', 'कामाची स्थिती अद्ययावत झाली.'));
      await loadTasks();
      if (details?.task.id === task.id) await openDetails(task.id);
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'Task status could not be updated.');
    }
  };

  const addComment = async (event: React.FormEvent) => {
    event.preventDefault();
    if (!details || !comment.trim()) return;
    try {
      await apiFetch(`/api/tasks/${details.task.id}/comments`, {
        method: 'POST',
        body: JSON.stringify({ comment }),
      });
      setComment('');
      await openDetails(details.task.id);
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'Comment could not be saved.');
    }
  };

  const uploadImages = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(event.target.files ?? []);
    event.target.value = '';
    if (!details || files.length === 0) return;
    setUploading(true);
    try {
      for (const file of files) {
        if (file.size > 2 * 1024 * 1024) throw new Error(`${file.name}: each image must be smaller than 2 MB.`);
        if (!['image/jpeg', 'image/png', 'image/webp'].includes(file.type)) throw new Error(`${file.name}: use JPEG, PNG, or WebP.`);
        const dataUrl = await new Promise<string>((resolve, reject) => {
          const reader = new FileReader();
          reader.onload = () => typeof reader.result === 'string' ? resolve(reader.result) : reject(new Error('Image could not be read.'));
          reader.onerror = () => reject(new Error('Image could not be read.'));
          reader.readAsDataURL(file);
        });
        await apiFetch(`/api/tasks/${details.task.id}/attachments`, {
          method: 'POST',
          body: JSON.stringify({ file_name: file.name, mime_type: file.type, data_base64: dataUrl }),
        });
      }
      await openDetails(details.task.id);
      await loadTasks();
      notify('success', text('Task images uploaded.', 'कामाची छायाचित्रे अपलोड झाली.'));
    } catch (error) {
      notify('error', error instanceof Error ? error.message : 'Task images could not be uploaded.');
    } finally {
      setUploading(false);
    }
  };

  const tabs: Array<[TaskView, string]> = [
    ['my', text('My Tasks', 'माझी कामे')],
    ['assigned', text('Assigned Tasks', 'नेमलेली कामे')],
    ['today', text('Daily Planner', 'दैनिक नियोजन')],
    ['calendar', text('Calendar', 'दिनदर्शिका')],
    ['completed', text('Completed', 'पूर्ण कामे')],
  ];

  const calendarDays = useMemo(() => {
    const first = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth(), 1));
    const daysInMonth = new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + 1, 0)).getUTCDate();
    const offset = (first.getUTCDay() + 6) % 7;
    return Array.from({ length: Math.ceil((offset + daysInMonth) / 7) * 7 }, (_, index) => {
      const day = index - offset + 1;
      return day > 0 && day <= daysInMonth
        ? isoDate(new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth(), day)))
        : '';
    });
  }, [month]);

  const visibleTasks = view === 'calendar' && selectedDate
    ? tasks.filter((task) => task.due_date.slice(0, 10) === selectedDate)
    : tasks;
  const dateTaskCounts = useMemo(() => tasks.reduce<Record<string, number>>((counts, task) => {
    const date = task.due_date.slice(0, 10);
    counts[date] = (counts[date] ?? 0) + 1;
    return counts;
  }, {}), [tasks]);

  const exportTasks = () => exportToCsv(
    'nursery-tasks.csv',
    ['Task', 'Type', 'Assigned To', 'Due Date', 'Priority', 'Status', 'Notes'],
    tasks.map((task) => [
      task.title,
      task.task_type === 'CUSTOM' ? task.custom_type : task.task_type,
      task.assigned_user_name || task.assigned_labour_name || '',
      task.due_date,
      task.priority,
      task.status,
      task.notes,
    ])
  );

  const inputClass = 'w-full rounded-lg border border-slate-300 bg-white px-3 py-2.5 text-sm focus:border-green-700 focus:outline-none';
  const labelClass = 'mb-1 block text-xs font-semibold text-slate-600';

  return (
    <div className="space-y-5">
      <header className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <div className="flex items-center gap-2">
            <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-green-50 text-green-800"><ListTodo className="h-5 w-5" /></span>
            <h1 className="text-xl font-bold text-slate-900">{text('Daily Task Management', 'दैनिक काम व्यवस्थापन')}</h1>
          </div>
          <p className="mt-1 text-sm text-slate-500">{text('Assign nursery work, track progress, and keep a dated activity history.', 'नर्सरीची कामे नेमा, प्रगती नोंदवा आणि दिनांकानुसार इतिहास पहा.')}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <button type="button" onClick={exportTasks} className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-slate-700"><Download className="h-4 w-4" />CSV</button>
          <button type="button" onClick={() => void loadTasks()} className="inline-flex min-h-10 items-center gap-2 rounded-lg border border-slate-300 bg-white px-3 text-sm font-medium text-slate-700"><RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />{text('Refresh', 'रीफ्रेश')}</button>
          {isAdmin && <button type="button" onClick={openNewTask} className="inline-flex min-h-10 items-center gap-2 rounded-lg bg-green-700 px-4 text-sm font-semibold text-white hover:bg-green-800"><Plus className="h-4 w-4" />{text('Assign Task', 'काम नेमा')}</button>}
        </div>
      </header>

      <div className="flex gap-1 overflow-x-auto border-b border-slate-200 pb-1">
        {tabs.map(([key, label]) => (
          <button key={key} type="button" onClick={() => setView(key)} className={`min-h-10 whitespace-nowrap rounded-t-lg border-b-2 px-3 text-sm ${view === key ? 'border-green-700 bg-green-50/60 font-semibold text-green-800' : 'border-transparent text-slate-600 hover:bg-slate-50'}`}>
            {label}
          </button>
        ))}
      </div>

      {view === 'calendar' && (
        <section className="rounded-xl border border-slate-200 bg-white p-3 sm:p-5">
          <div className="mb-3 flex items-center justify-between">
            <button type="button" onClick={() => setMonth(new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() - 1, 1)))} className="rounded-lg p-2 hover:bg-slate-100" aria-label="Previous month"><ChevronLeft className="h-5 w-5" /></button>
            <h2 className="text-sm font-bold text-slate-800">{month.toLocaleDateString(isMr ? 'mr-IN' : 'en-US', { month: 'long', year: 'numeric', timeZone: 'UTC' })}</h2>
            <button type="button" onClick={() => setMonth(new Date(Date.UTC(month.getUTCFullYear(), month.getUTCMonth() + 1, 1)))} className="rounded-lg p-2 hover:bg-slate-100" aria-label="Next month"><ChevronRight className="h-5 w-5" /></button>
          </div>
          <div className="grid grid-cols-7 gap-1 text-center text-[11px] font-semibold text-slate-500">
            {['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'].map((day) => <div key={day} className="py-2">{day}</div>)}
            {calendarDays.map((date, index) => (
              <button key={`${date}-${index}`} type="button" disabled={!date} onClick={() => date && setSelectedDate(date)} className={`min-h-12 rounded-lg border p-1 text-sm ${date === selectedDate ? 'border-green-700 bg-green-50 text-green-800' : 'border-transparent hover:bg-slate-50'} ${!date ? 'invisible' : ''}`}>
                {date ? <><span>{Number(date.slice(-2))}</span>{dateTaskCounts[date] ? <span className="mx-auto mt-0.5 block h-1.5 w-1.5 rounded-full bg-green-700" aria-label={`${dateTaskCounts[date]} tasks`} /> : null}</> : ''}
              </button>
            ))}
          </div>
          <p className="mt-2 text-xs text-slate-500">{formatDate(selectedDate)} · {dateTaskCounts[selectedDate] ?? 0} {text('tasks', 'कामे')}</p>
        </section>
      )}

      {loading ? (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">{Array.from({ length: 6 }, (_, index) => <div key={index} className="h-36 animate-pulse rounded-xl border border-slate-200 bg-white" />)}</div>
      ) : visibleTasks.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white px-5 py-14 text-center">
          <CalendarDays className="mx-auto h-8 w-8 text-slate-300" />
          <p className="mt-3 text-sm font-semibold text-slate-700">{text('No tasks in this view.', 'या दृश्यात कामे नाहीत.')}</p>
          <p className="mt-1 text-xs text-slate-500">{isAdmin ? text('Assign a task to get started.', 'सुरुवात करण्यासाठी काम नेमा.') : text('Your assigned tasks will appear here.', 'तुम्हाला नेमलेली कामे येथे दिसतील.')}</p>
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {visibleTasks.map((task) => (
            <article key={task.id} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="flex items-start justify-between gap-2">
                <button type="button" onClick={() => void openDetails(task.id)} className="min-w-0 text-left">
                  <p className="truncate text-sm font-bold text-slate-900">{task.title}</p>
                  <p className="mt-1 text-xs text-slate-500">{task.task_type === 'CUSTOM' ? task.custom_type : task.task_type.replaceAll('_', ' ')}</p>
                </button>
                <span className={`shrink-0 rounded-full px-2 py-1 text-[10px] font-bold ${priorityClasses[task.priority]}`}>{task.priority}</span>
              </div>
              <div className="mt-3 flex flex-wrap items-center gap-2 text-xs">
                <span className={`rounded-full px-2 py-1 font-semibold ${statusClasses[task.status]}`}>{task.status.replaceAll('_', ' ')}</span>
                <span className="inline-flex items-center gap-1 text-slate-500"><Clock3 className="h-3.5 w-3.5" />{formatDate(task.due_date)}</span>
                {task.recurrence_rule !== 'NONE' && <span className="rounded-full bg-purple-50 px-2 py-1 text-purple-700">{task.recurrence_rule.toLowerCase()}</span>}
                {task.attachment_count > 0 && <span className="inline-flex items-center gap-1 text-slate-500"><ImagePlus className="h-3.5 w-3.5" />{task.attachment_count}</span>}
              </div>
              <div className="mt-3 flex items-center justify-between gap-2 border-t border-slate-100 pt-3">
                <span className="truncate text-xs text-slate-500">{task.assigned_user_name || task.assigned_labour_name || text('Unassigned', 'नेमलेले नाही')}</span>
                {task.status !== 'COMPLETED' && task.status !== 'CANCELLED' && (
                  <div className="flex shrink-0 gap-1">
                    {task.status === 'PENDING' && <button type="button" onClick={() => void updateStatus(task, 'IN_PROGRESS')} className="min-h-8 rounded-md border border-blue-200 px-2 text-[11px] font-semibold text-blue-700">{text('Start', 'सुरू')}</button>}
                    <button type="button" onClick={() => void updateStatus(task, 'COMPLETED')} className="inline-flex min-h-8 items-center gap-1 rounded-md bg-green-700 px-2 text-[11px] font-semibold text-white"><Check className="h-3 w-3" />{text('Done', 'पूर्ण')}</button>
                  </div>
                )}
              </div>
            </article>
          ))}
        </div>
      )}

      {showForm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-3">
          <form onSubmit={saveTask} className="max-h-[92vh] w-full max-w-2xl space-y-4 overflow-y-auto rounded-xl bg-white p-5 shadow-xl">
            <header className="flex items-center justify-between gap-3">
              <h2 className="text-lg font-bold text-slate-900">{editingId ? text('Edit task', 'काम संपादित करा') : text('Assign a task', 'काम नेमा')}</h2>
              <button type="button" onClick={() => setShowForm(false)} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100" aria-label="Close"><X className="h-5 w-5" /></button>
            </header>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="sm:col-span-2"><span className={labelClass}>{text('Task title', 'कामाचे नाव')} *</span><input required maxLength={255} value={form.title} onChange={(event) => setForm({ ...form, title: event.target.value })} className={inputClass} /></label>
              <label><span className={labelClass}>{text('Task type', 'कामाचा प्रकार')}</span><select value={form.task_type} onChange={(event) => setForm({ ...form, task_type: event.target.value as TaskType })} className={inputClass}>{taskTypes.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select></label>
              {form.task_type === 'CUSTOM' && <label><span className={labelClass}>{text('Custom task type', 'इतर कामाचा प्रकार')} *</span><input required maxLength={128} value={form.custom_type} onChange={(event) => setForm({ ...form, custom_type: event.target.value })} className={inputClass} /></label>}
              <label><span className={labelClass}>{text('Priority', 'प्राधान्य')}</span><select value={form.priority} onChange={(event) => setForm({ ...form, priority: event.target.value as TaskPriority })} className={inputClass}>{(['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] as TaskPriority[]).map((value) => <option key={value} value={value}>{value}</option>)}</select></label>
              <label><span className={labelClass}>{text('Due date', 'अंतिम तारीख')} *</span><input type="date" required value={form.due_date} onChange={(event) => setForm({ ...form, due_date: event.target.value })} className={inputClass} /></label>
              <label><span className={labelClass}>{text('Assign to staff or labour', 'कर्मचारी किंवा मजूर निवडा')} *</span><select required value={form.assignee} onChange={(event) => setForm({ ...form, assignee: event.target.value })} className={inputClass}><option value="">{text('Select assignee', 'निवडा')}</option><optgroup label="Staff">{staff.map((person) => <option key={`user-${person.id}`} value={`user:${person.id}`}>{person.name} · {person.role.replace('nursery_', '')}</option>)}</optgroup><optgroup label="Labour">{labour.map((person) => <option key={`labour-${person.id}`} value={`labour:${person.id}`}>{person.name}</option>)}</optgroup></select></label>
              <label><span className={labelClass}>{text('Recurring', 'आवर्ती')}</span><select value={form.recurrence_rule} onChange={(event) => setForm({ ...form, recurrence_rule: event.target.value })} className={inputClass}><option value="NONE">{text('Does not repeat', 'पुन्हा नाही')}</option><option value="DAILY">{text('Daily', 'दररोज')}</option><option value="WEEKLY">{text('Weekly', 'दर आठवड्याला')}</option><option value="MONTHLY">{text('Monthly', 'दर महिन्याला')}</option></select></label>
              {form.recurrence_rule !== 'NONE' && <label><span className={labelClass}>{text('Repeat until (optional)', 'पुनरावृत्ती समाप्ती तारीख')}</span><input type="date" min={form.due_date} value={form.recurrence_end_date} onChange={(event) => setForm({ ...form, recurrence_end_date: event.target.value })} className={inputClass} /></label>}
              <label className="sm:col-span-2"><span className={labelClass}>{text('Task notes', 'कामाच्या नोंदी')}</span><textarea rows={3} maxLength={5000} value={form.notes} onChange={(event) => setForm({ ...form, notes: event.target.value })} className={inputClass} /></label>
            </div>
            <div className="flex justify-end gap-2 border-t border-slate-100 pt-3">
              <button type="button" onClick={() => setShowForm(false)} className="min-h-10 rounded-lg border border-slate-300 px-4 text-sm">{text('Cancel', 'रद्द करा')}</button>
              <button type="submit" disabled={saving} className="min-h-10 rounded-lg bg-green-700 px-5 text-sm font-semibold text-white disabled:opacity-60">{saving ? text('Saving…', 'जतन होत आहे…') : text('Save task', 'काम जतन करा')}</button>
            </div>
          </form>
        </div>
      )}

      {details && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-3" onMouseDown={(event) => { if (event.target === event.currentTarget) setDetails(null); }}>
          <section className="max-h-[92vh] w-full max-w-3xl overflow-y-auto rounded-xl bg-white p-5 shadow-xl">
            <header className="flex items-start justify-between gap-3 border-b border-slate-100 pb-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2"><h2 className="text-lg font-bold text-slate-900">{details.task.title}</h2><span className={`rounded-full px-2 py-1 text-[10px] font-bold ${priorityClasses[details.task.priority]}`}>{details.task.priority}</span><span className={`rounded-full px-2 py-1 text-[10px] font-semibold ${statusClasses[details.task.status]}`}>{details.task.status.replaceAll('_', ' ')}</span></div>
                <p className="mt-1 text-xs text-slate-500">{details.task.task_type === 'CUSTOM' ? details.task.custom_type : details.task.task_type.replaceAll('_', ' ')} · {formatDate(details.task.due_date)} · {details.task.assigned_user_name || details.task.assigned_labour_name || text('Unassigned', 'नेमलेले नाही')}</p>
              </div>
              <button type="button" onClick={() => setDetails(null)} className="rounded-lg p-2 text-slate-500 hover:bg-slate-100" aria-label="Close task details"><X className="h-5 w-5" /></button>
            </header>
            {details.task.notes && <p className="whitespace-pre-wrap py-4 text-sm text-slate-700">{details.task.notes}</p>}
            <div className="mt-3 flex flex-wrap gap-2">
              {isAdmin && !['COMPLETED', 'CANCELLED'].includes(details.task.status) && <button type="button" onClick={() => openEditTask(details.task)} className="min-h-9 rounded-lg border border-slate-300 px-3 text-xs font-semibold text-slate-700">{text('Edit', 'संपादित करा')}</button>}
              {details.task.status === 'PENDING' && <button type="button" onClick={() => void updateStatus(details.task, 'IN_PROGRESS')} className="min-h-9 rounded-lg border border-blue-200 px-3 text-xs font-semibold text-blue-700">{text('Start task', 'काम सुरू करा')}</button>}
              {!['COMPLETED', 'CANCELLED'].includes(details.task.status) && <button type="button" onClick={() => void updateStatus(details.task, 'COMPLETED')} className="min-h-9 rounded-lg bg-green-700 px-3 text-xs font-semibold text-white">{text('Mark completed', 'पूर्ण झाले म्हणून नोंदवा')}</button>}
              {isAdmin && !['COMPLETED', 'CANCELLED'].includes(details.task.status) && <button type="button" onClick={() => void updateStatus(details.task, 'CANCELLED')} className="min-h-9 rounded-lg border border-red-200 px-3 text-xs font-semibold text-red-700">{text('Cancel task', 'काम रद्द करा')}</button>}
            </div>
            <div className="mt-5 grid gap-5 lg:grid-cols-2">
              <section>
                <h3 className="flex items-center gap-2 text-sm font-bold text-slate-800"><ImagePlus className="h-4 w-4" />{text('Task images', 'कामाची छायाचित्रे')}</h3>
                {details.attachments.length > 0 && <div className="mt-2 grid gap-2 sm:grid-cols-2">{details.attachments.map((attachment) => <div key={attachment.id} className="rounded-lg border border-slate-100 p-2"><TaskImage taskId={details.task.id} attachment={attachment} /><p className="mt-1 truncate text-[11px] text-slate-500">{attachment.file_name}</p></div>)}</div>}
                <label className="mt-3 inline-flex min-h-9 cursor-pointer items-center gap-2 rounded-lg border border-slate-300 px-3 text-xs font-semibold text-slate-700">
                  <ImagePlus className="h-4 w-4" />{uploading ? text('Uploading…', 'अपलोड होत आहे…') : text('Add images (max 2 MB each)', 'छायाचित्रे जोडा (प्रत्येकी 2 MB पर्यंत)')}
                  <input type="file" accept="image/jpeg,image/png,image/webp" multiple disabled={uploading} onChange={(event) => void uploadImages(event)} className="sr-only" />
                </label>
              </section>
              <section>
                <h3 className="flex items-center gap-2 text-sm font-bold text-slate-800"><MessageSquare className="h-4 w-4" />{text('Comments', 'टिप्पण्या')}</h3>
                <form onSubmit={addComment} className="mt-2 flex gap-2"><input maxLength={2000} value={comment} onChange={(event) => setComment(event.target.value)} placeholder={text('Add a comment…', 'टिप्पणी लिहा…')} className="min-w-0 flex-1 rounded-lg border border-slate-300 px-3 py-2 text-sm" /><button type="submit" disabled={!comment.trim()} className="rounded-lg bg-slate-900 px-3 text-xs font-semibold text-white disabled:opacity-50">{text('Add', 'जोडा')}</button></form>
                <div className="mt-3 max-h-52 space-y-2 overflow-y-auto">{details.comments.map((item) => <div key={item.id} className="rounded-lg bg-slate-50 p-3"><p className="whitespace-pre-wrap text-sm text-slate-700">{item.comment}</p><p className="mt-1 text-[11px] text-slate-500">{item.author_name} · {formatDate(item.created_at)}</p></div>)}{details.comments.length === 0 && <p className="py-4 text-center text-xs text-slate-500">{text('No comments yet.', 'अद्याप टिप्पण्या नाहीत.')}</p>}</div>
              </section>
            </div>
            <section className="mt-5 border-t border-slate-100 pt-4">
              <h3 className="text-sm font-bold text-slate-800">{text('Activity history', 'कामाचा इतिहास')}</h3>
              <div className="mt-2 space-y-2">{details.activity.map((item) => <div key={item.id} className="flex gap-2 text-xs"><span className="mt-1 h-2 w-2 shrink-0 rounded-full bg-green-600" /><p className="text-slate-700"><span className="font-semibold">{item.actor_name}</span> · {item.details} <span className="text-slate-400">({formatDate(item.created_at)})</span></p></div>)}</div>
            </section>
          </section>
        </div>
      )}
    </div>
  );
};
