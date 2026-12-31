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
      expect(screen.queryByRole('button', { name: /^Edit/ })).not.toBeInTheDocument();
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

  it('clears "target met" when the result is blanked, and keeps the draft when a save fails', async () => {
    mocks.updateTeamAward.mockRejectedValue(Object.assign(new Error('This award changed while you were editing.'), { code: 'functions/aborted' }));
    render(<AwardsPage />);
    fireEvent.click(screen.getByRole('button', { name: 'Edit Reach Award' }));
    fireEvent.change(screen.getByLabelText('Result'), { target: { value: '' } });
    expect(screen.getByRole('checkbox', { name: 'Target met' })).not.toBeChecked();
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
