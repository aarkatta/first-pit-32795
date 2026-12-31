import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { mergeAwards, type TeamAward } from '@/lib/awards';
import type * as Awards from '@/lib/awards';
import { AwardsPage } from './AwardsPage';

const mocks = vi.hoisted(() => ({
  useTeamContext: vi.fn(),
  useOnlineStatus: vi.fn(),
  subscribeTeamAwards: vi.fn(),
  updateTeamAward: vi.fn(),
  services: { firestore: {} }
}));

vi.mock('@/lib/auth-context', () => ({ useAuth: () => ({ user: { uid: 'user-1' } }) }));
vi.mock('@/lib/team-context', () => ({ useTeamContext: mocks.useTeamContext }));
vi.mock('@/lib/use-online-status', () => ({ useOnlineStatus: mocks.useOnlineStatus }));
vi.mock('@/lib/firebase', () => ({ getFirebaseServices: () => mocks.services }));
vi.mock('@/lib/awards', async (original) => ({
  ...(await original<typeof Awards>()),
  subscribeTeamAwards: mocks.subscribeTeamAwards,
  updateTeamAward: mocks.updateTeamAward
}));

const saved = mergeAwards([{ awardId: 'reach', summary: 'Mentored two rookie teams.', version: 4, metrics: [{ id: 'm1', label: 'Teams mentored', current: '2', target: '2', achieved: true }] }]);
let push: (awards: TeamAward[]) => void;
let fail: (error: unknown) => void;

function activateTeam(role: string, program?: string) {
  mocks.useTeamContext.mockReturnValue({ status: 'ready', activeTeam: { teamId: 'team-1', role, status: 'active', team: { name: 'Titans', program } } });
}

describe('AwardsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.useOnlineStatus.mockReturnValue(true);
    mocks.updateTeamAward.mockResolvedValue({ awardId: 'reach', version: 5 });
    mocks.subscribeTeamAwards.mockImplementation((_db, _team, onNext, onError) => { push = onNext; fail = onError; onNext(saved); return () => undefined; });
    activateTeam('coach', 'ftc');
  });

  it('shows the three groups, each award and its results', () => {
    render(<AwardsPage />);
    expect(screen.getAllByRole('article')).toHaveLength(9);
    expect(screen.getByRole('heading', { name: 'Documentation & All-Around Awards' })).toBeInTheDocument();
    const reach = within(screen.getByRole('article', { name: 'Reach Award' }));
    expect(reach.getByText('Mentored two rookie teams.')).toBeInTheDocument();
    expect(reach.getByText('1 of 1 targets met')).toBeInTheDocument();
  });

  it('is read-only for a parent and a mentor, and absent for an FLL team', () => {
    for (const role of ['parent', 'mentor']) {
      activateTeam(role, 'ftc');
      const { unmount } = render(<AwardsPage />);
      expect(screen.queryByRole('button', { name: /^Edit|target met$/ })).not.toBeInTheDocument();
      unmount();
    }
    mocks.subscribeTeamAwards.mockClear();
    activateTeam('coach');
    render(<AwardsPage />);
    expect(screen.getByText('Awards are for FTC teams')).toBeInTheDocument();
    expect(mocks.subscribeTeamAwards).not.toHaveBeenCalled();
  });

  it('keeps the draft when a teammate saves first, and saves on top of their version', async () => {
    activateTeam('student', 'ftc');
    render(<AwardsPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit Reach Award' }));
    fireEvent.change(screen.getByLabelText('Result'), { target: { value: '3' } });
    act(() => push(saved.map((award) => (award.id === 'reach' ? { ...award, version: 9, summary: 'Their summary' } : award))));
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    fireEvent.click(screen.getByRole('button', { name: 'Bring in changes' }));
    expect(screen.getByLabelText('What we did')).toHaveValue('Their summary');
    expect(screen.getByLabelText('Result')).toHaveValue('3');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(screen.queryByRole('form')).not.toBeInTheDocument());
    expect(mocks.updateTeamAward).toHaveBeenCalledWith(expect.objectContaining({ awardId: 'reach', expectedVersion: 9, summary: 'Their summary', metrics: [expect.objectContaining({ current: '3', achieved: true })] }));
  });

  it('explains an empty result when "Target met" is ticked, and saves once it is filled in', async () => {
    const message = 'The result is empty. Fill in the result first.';
    render(<AwardsPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit Reach Award' }));
    const box = screen.getByRole('checkbox', { name: 'Target met' });
    const result = screen.getByLabelText('Result');
    fireEvent.click(box);
    fireEvent.change(result, { target: { value: ' ' } });
    expect(box).toBeEnabled();
    expect(screen.queryByText(message)).not.toBeInTheDocument();
    fireEvent.click(box);
    expect(box).toBeChecked();
    expect(screen.getByRole('alert')).toHaveTextContent(message);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(mocks.updateTeamAward).not.toHaveBeenCalled();
    expect(result).toHaveFocus();
    fireEvent.change(result, { target: { value: '3' } });
    expect(screen.queryByText(message)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(mocks.updateTeamAward).toHaveBeenCalledWith(expect.objectContaining({ metrics: [expect.objectContaining({ current: '3', achieved: true })] })));
  });

  it('marks a measure met or not met from its circle', async () => {
    render(<AwardsPage />);
    const circle = () => screen.getByRole('button', { name: 'Teams mentored: target met' });
    expect(circle()).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(circle());
    expect(circle()).toBeDisabled();
    await waitFor(() => expect(mocks.updateTeamAward).toHaveBeenCalledWith(expect.objectContaining({ awardId: 'reach', expectedVersion: 4, summary: 'Mentored two rookie teams.', metrics: [expect.objectContaining({ current: '2', achieved: false })] })));
    // Still locked until the saved version arrives, so a second click cannot be stale.
    await act(async () => undefined);
    expect(circle()).toBeDisabled();
    act(() => push(saved.map((award) => (award.id === 'reach' ? { ...award, version: 5, metrics: award.metrics.map((metric) => ({ ...metric, achieved: false })) } : award))));
    expect(circle()).toBeEnabled();
    expect(circle()).toHaveAttribute('aria-pressed', 'false');
    mocks.updateTeamAward.mockRejectedValue(new Error('Could not save.'));
    fireEvent.click(circle());
    expect(await screen.findByText('Could not save.')).toBeInTheDocument();
    expect(circle()).toBeEnabled();
  });

  it('asks for the result when a circle without one is clicked', () => {
    render(<AwardsPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Prototypes Tested: target met' }));
    const form = within(screen.getByRole('form', { name: 'Edit Innovate Award' }));
    expect(form.getByRole('alert')).toHaveTextContent('The result is empty. Fill in the result first.');
    expect(form.getAllByRole('checkbox').map((box) => (box as HTMLInputElement).checked)).toEqual([false, true, false, false, false]);
    expect(form.getAllByLabelText('Result')[1]).toHaveFocus();
    expect(mocks.updateTeamAward).not.toHaveBeenCalled();
  });

  it('keeps the draft when a save fails', async () => {
    mocks.updateTeamAward.mockRejectedValue(Object.assign(new Error('This award changed while you were editing.'), { code: 'functions/aborted' }));
    render(<AwardsPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit Reach Award' }));
    fireEvent.change(screen.getByLabelText('What we did'), { target: { value: 'My draft' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('This award changed while you were editing.')).toBeInTheDocument();
    expect(screen.getByLabelText('What we did')).toHaveValue('My draft');
  });

  it('offers a retry after a failed read and blocks edits offline', () => {
    const { unmount } = render(<AwardsPage />);
    act(() => fail(new Error('Boom')));
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(screen.getAllByRole('article')).toHaveLength(9);
    unmount();
    mocks.useOnlineStatus.mockReturnValue(false);
    render(<AwardsPage />);
    expect(screen.getByText('You are offline')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit Reach Award' })).toBeDisabled();
  });
});
