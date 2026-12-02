import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { ReduceLoadModal, AddProjectsModal } from '../UtilizationActionModals';
import { api } from '../../../lib/api-client';
import type { PersonUtilizationData } from '../UtilizationReport';
import type { Role } from '../../../types';

const mockToast = jest.fn();

jest.mock('../../../hooks/use-toast', () => ({
  useToast: () => ({ toast: mockToast }),
}));

jest.mock('../../../lib/api-client', () => ({
  api: {
    assignments: {
      list: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
    projects: {
      list: jest.fn(),
    },
  },
}));

const mockedApi = api as unknown as {
  assignments: {
    list: jest.Mock;
    create: jest.Mock;
    update: jest.Mock;
    delete: jest.Mock;
  };
  projects: {
    list: jest.Mock;
  };
};

function renderWithQuery(ui: React.ReactElement) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const invalidateSpy = jest.spyOn(queryClient, 'invalidateQueries');
  const utils = render(
    <QueryClientProvider client={queryClient}>{ui}</QueryClientProvider>
  );
  return { ...utils, queryClient, invalidateSpy };
}

const overPerson: PersonUtilizationData = {
  id: 'person-1',
  name: 'Alice Chen',
  role: 'Developer',
  role_id: 'role-dev',
  utilization: 140,
  availableHours: 8,
  projectCount: 2,
  projects: 'Alpha, Beta',
};

const underPerson: PersonUtilizationData = {
  id: 'person-2',
  name: 'Bob Lin',
  role: 'Developer',
  role_id: 'role-dev',
  utilization: 40,
  availableHours: 8,
  projectCount: 1,
  projects: 'Existing Proj',
};

const sampleRoles: Role[] = [
  { id: 'role-dev', name: 'Developer' } as Role,
  { id: 'role-qa', name: 'QA' } as Role,
];

const reportFilters = { startDate: '2026-11-01', endDate: '2026-12-31' };

describe('ReduceLoadModal', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockedApi.assignments.list.mockResolvedValue({
      data: {
        data: [
          {
            id: 'asg-small',
            project_id: 'proj-b',
            project_name: 'Beta Portal',
            person_id: 'person-1',
            role_id: 'role-dev',
            role_name: 'Developer',
            allocation_percentage: 40,
            start_date: '2026-11-01',
            end_date: '2026-12-31',
            version: 1,
          },
          {
            id: 'asg-big',
            project_id: 'proj-a',
            project_name: 'Alpha Core',
            person_id: 'person-1',
            role_id: 'role-dev',
            role_name: 'Developer',
            allocation_percentage: 100,
            start_date: '2026-11-01',
            end_date: '2026-12-31',
            version: 3,
          },
        ],
      },
    });
  });

  it('G-1: queries active assignments filtered by the report date window, sorts highest first, and updates with expected_version', async () => {
    const user = userEvent.setup();
    mockedApi.assignments.update.mockResolvedValue({ data: { success: true } });

    const { invalidateSpy } = renderWithQuery(
      <ReduceLoadModal
        isOpen={true}
        onClose={jest.fn()}
        person={overPerson}
        filters={reportFilters}
        scenarioId="baseline"
      />
    );

    expect(await screen.findByText('Alpha Core')).toBeInTheDocument();
    expect(mockedApi.assignments.list).toHaveBeenCalledWith({
      person_id: 'person-1',
      status: 'active',
      start_date: '2026-11-01',
      end_date: '2026-12-31',
      limit: 2000,
    });

    const titles = screen.getAllByText(/Alpha Core|Beta Portal/).map((el) => el.textContent);
    expect(titles).toEqual(['Alpha Core', 'Beta Portal']);

    const alphaInput = screen.getByLabelText(/Alpha Core/i);
    await user.clear(alphaInput);
    await user.type(alphaInput, '60');

    expect(screen.getByText(/After change: 100%/)).toBeInTheDocument();

    const saveButtons = screen.getAllByRole('button', { name: 'Save' });
    await user.click(saveButtons[0]);

    await waitFor(() => {
      expect(mockedApi.assignments.update).toHaveBeenCalledWith('asg-big', {
        allocation_percentage: 60,
        expected_version: 3,
      });
    });
    expect(invalidateSpy).toHaveBeenCalled();
    expect(mockToast).toHaveBeenCalled();
  });

  it('G-2: shows inline validation error and aria-invalid when an invalid allocation is entered', async () => {
    const user = userEvent.setup();

    renderWithQuery(
      <ReduceLoadModal
        isOpen={true}
        onClose={jest.fn()}
        person={overPerson}
        filters={reportFilters}
        scenarioId="baseline"
      />
    );

    expect(await screen.findByText('Alpha Core')).toBeInTheDocument();
    const alphaInput = screen.getByLabelText(/Alpha Core/i);
    await user.clear(alphaInput);
    await user.type(alphaInput, '0');

    expect(alphaInput).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByRole('alert')).toHaveTextContent(
      'Allocation must be an integer between 1 and 100.'
    );
  });

  it('G-4: locks all rows while a mutation is pending and reloads assignments on HTTP 409 conflict', async () => {
    const user = userEvent.setup();
    let rejectUpdate!: (err: unknown) => void;
    mockedApi.assignments.update.mockImplementation(
      () => new Promise((_resolve, reject) => { rejectUpdate = reject; })
    );

    renderWithQuery(
      <ReduceLoadModal
        isOpen={true}
        onClose={jest.fn()}
        person={overPerson}
        filters={reportFilters}
        scenarioId="baseline"
      />
    );

    expect(await screen.findByText('Alpha Core')).toBeInTheDocument();
    const alphaInput = screen.getByLabelText(/Alpha Core/i);
    await user.clear(alphaInput);
    await user.type(alphaInput, '50');

    const saveButtons = screen.getAllByRole('button', { name: 'Save' });
    const removeButtons = screen.getAllByRole('button', { name: 'Remove' });
    await user.click(saveButtons[0]);

    // While row 0 is in-flight, row 1 actions must also be disabled (no concurrent clobber)
    expect(removeButtons[1]).toBeDisabled();

    rejectUpdate({ response: { status: 409, data: { message: 'Version conflict' } } });

    expect(await screen.findByRole('alert')).toHaveTextContent(/changed elsewhere/i);
    await waitFor(() => {
      expect(mockedApi.assignments.list).toHaveBeenCalledTimes(2);
    });
  });

  it('G-5: requires two-step confirmation and keeps focus inside the row on enter/cancel', async () => {
    const user = userEvent.setup();
    mockedApi.assignments.delete.mockResolvedValue({ data: { success: true } });

    renderWithQuery(
      <ReduceLoadModal
        isOpen={true}
        onClose={jest.fn()}
        person={overPerson}
        filters={reportFilters}
        scenarioId="baseline"
      />
    );

    expect(await screen.findByText('Alpha Core')).toBeInTheDocument();
    const firstRemove = screen.getAllByRole('button', { name: 'Remove' })[0];
    await user.click(firstRemove);

    expect(mockedApi.assignments.delete).not.toHaveBeenCalled();
    const cancelBtn = screen.getByRole('button', { name: 'Cancel' });
    await waitFor(() => {
      expect(document.activeElement).toBe(cancelBtn);
    });

    // Cancelling returns focus to the row's Remove button
    await user.click(cancelBtn);
    await waitFor(() => {
      expect(document.activeElement).toBe(screen.getAllByRole('button', { name: 'Remove' })[0]);
    });

    // Re-enter confirm and complete removal
    await user.click(screen.getAllByRole('button', { name: 'Remove' })[0]);
    await user.click(screen.getByRole('button', { name: 'Confirm Remove' }));

    await waitFor(() => {
      expect(mockedApi.assignments.delete).toHaveBeenCalledWith('asg-big');
    });
  });

  it('F9: renders localized fallback instead of raw UUID when project_name is missing', async () => {
    mockedApi.assignments.list.mockResolvedValueOnce({
      data: {
        data: [
          {
            id: 'asg-noname',
            project_id: 'uuid-9999-aaaa',
            project_name: '',
            person_id: 'person-1',
            role_id: 'role-dev',
            allocation_percentage: 50,
            version: 1,
          },
        ],
      },
    });

    renderWithQuery(
      <ReduceLoadModal
        isOpen={true}
        onClose={jest.fn()}
        person={overPerson}
        filters={reportFilters}
        scenarioId="baseline"
      />
    );

    expect(await screen.findByText('Untitled project')).toBeInTheDocument();
    expect(screen.queryByText('uuid-9999-aaaa')).not.toBeInTheDocument();
  });
});

describe('AddProjectsModal', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockedApi.assignments.list.mockResolvedValue({
      data: {
        data: [
          {
            id: 'asg-existing',
            project_id: 'proj-existing',
            project_name: 'Existing Proj',
            person_id: 'person-2',
            role_id: 'role-dev',
            allocation_percentage: 40,
          },
        ],
      },
    });
    // Real /api/projects shape: no legacy allocation_status field
    mockedApi.projects.list.mockResolvedValue({
      data: {
        data: [
          { id: 'proj-existing', name: 'Existing Proj', priority: 1, project_type_name: 'Core' },
          { id: 'proj-open-p2', name: 'Mobile Redesign', priority: 2, project_type_name: 'App' },
          { id: 'proj-open-p1', name: 'Billing Upgrade', priority: 1, project_type_name: 'Core' },
        ],
        pagination: { total: 3 },
      },
    });
  });

  it('G-1 + D1: passes window/active filters, lists real projects, assigns, and keeps modal open for consecutive assignments', async () => {
    const user = userEvent.setup();
    const onClose = jest.fn();
    mockedApi.assignments.create.mockResolvedValue({
      data: { success: true, data: { id: 'asg-new' } },
    });

    const { invalidateSpy } = renderWithQuery(
      <AddProjectsModal
        isOpen={true}
        onClose={onClose}
        person={underPerson}
        filters={reportFilters}
        roles={sampleRoles}
        scenarioId="baseline"
      />
    );

    expect(await screen.findByText('Billing Upgrade')).toBeInTheDocument();
    expect(mockedApi.assignments.list).toHaveBeenCalledWith({
      person_id: 'person-2',
      status: 'active',
      start_date: '2026-11-01',
      end_date: '2026-12-31',
      limit: 2000,
    });
    expect(screen.getByText('Mobile Redesign')).toBeInTheDocument();
    expect(screen.getByText('Assigned 40%')).toBeInTheDocument();

    const searchInput = screen.getByPlaceholderText(/Search projects/i);
    await user.type(searchInput, 'Mobile');
    expect(screen.queryByText('Billing Upgrade')).not.toBeInTheDocument();
    expect(screen.getByText('Mobile Redesign')).toBeInTheDocument();

    const allocInput = screen.getByLabelText('Allocation (%)');
    await user.clear(allocInput);
    await user.type(allocInput, '35');
    expect(screen.getByText('Projected total: 75%')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Assign' }));

    await waitFor(() => {
      expect(mockedApi.assignments.create).toHaveBeenCalledWith({
        person_id: 'person-2',
        project_id: 'proj-open-p2',
        role_id: 'role-dev',
        allocation_percentage: 35,
        assignment_date_mode: 'fixed',
        start_date: '2026-11-01',
        end_date: '2026-12-31',
      });
    });
    expect(invalidateSpy).toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(mockToast).toHaveBeenCalled();
  });

  it('G-1: does not add allocation to projected total when chosen dates fall outside the report window', async () => {
    const user = userEvent.setup();

    renderWithQuery(
      <AddProjectsModal
        isOpen={true}
        onClose={jest.fn()}
        person={underPerson}
        filters={reportFilters}
        roles={sampleRoles}
        scenarioId="baseline"
      />
    );

    expect(await screen.findByText('Billing Upgrade')).toBeInTheDocument();
    const startInput = screen.getByLabelText('Start Date');
    const endInput = screen.getByLabelText('End Date');
    await user.clear(startInput);
    await user.type(startInput, '2027-02-01');
    await user.clear(endInput);
    await user.type(endInput, '2027-03-01');

    expect(screen.getByText(/outside the current report range/i)).toBeInTheDocument();
    expect(screen.queryByText(/Projected total:/)).not.toBeInTheDocument();
  });

  it('G-2: marks invalid field with aria-invalid and focuses it when validation fails', async () => {
    const user = userEvent.setup();

    renderWithQuery(
      <AddProjectsModal
        isOpen={true}
        onClose={jest.fn()}
        person={underPerson}
        filters={{ startDate: '2026-12-31', endDate: '2026-11-01' }}
        roles={sampleRoles}
        scenarioId="baseline"
      />
    );

    expect(await screen.findByText('Billing Upgrade')).toBeInTheDocument();
    const assignButtons = screen.getAllByRole('button', { name: 'Assign' });
    await user.click(assignButtons[0]);

    const endInput = screen.getByLabelText('End Date');
    expect(endInput).toHaveAttribute('aria-invalid', 'true');
    expect(document.activeElement).toBe(endInput);
    expect(screen.getByRole('alert')).toHaveTextContent('End date must be on or after start date.');
    expect(mockedApi.assignments.create).not.toHaveBeenCalled();
  });

  it('G-3: preserves user draft inputs when parent rerenders with new person and roles references', async () => {
    const user = userEvent.setup();

    const { rerender, queryClient } = renderWithQuery(
      <AddProjectsModal
        isOpen={true}
        onClose={jest.fn()}
        person={underPerson}
        filters={reportFilters}
        roles={sampleRoles}
        scenarioId="baseline"
      />
    );

    expect(await screen.findByText('Billing Upgrade')).toBeInTheDocument();
    const allocInput = screen.getByLabelText('Allocation (%)');
    await user.clear(allocInput);
    await user.type(allocInput, '45');
    const searchInput = screen.getByPlaceholderText(/Search projects/i);
    await user.type(searchInput, 'Billing');

    // Simulate background refetch passing new object/array references for the same person
    rerender(
      <QueryClientProvider client={queryClient}>
        <AddProjectsModal
          isOpen={true}
          onClose={jest.fn()}
          person={{ ...underPerson, utilization: 55 }}
          filters={reportFilters}
          roles={[...sampleRoles]}
          scenarioId="baseline"
        />
      </QueryClientProvider>
    );

    expect(screen.getByLabelText('Allocation (%)')).toHaveValue(45);
    expect(screen.getByPlaceholderText(/Search projects/i)).toHaveValue('Billing');
  });

  it('G-6: displays visible warning with retry when loading existing assignments fails', async () => {
    mockedApi.assignments.list.mockRejectedValueOnce(new Error('Network Error'));

    renderWithQuery(
      <AddProjectsModal
        isOpen={true}
        onClose={jest.fn()}
        person={underPerson}
        filters={reportFilters}
        roles={sampleRoles}
        scenarioId="baseline"
      />
    );

    expect(await screen.findByRole('alert')).toHaveTextContent(/Could not load existing assignments/i);
    expect(screen.getByRole('button', { name: 'Retry' })).toBeInTheDocument();
  });

  it('F8: separates empty search state with a Clear search button and notes truncation over 500 projects', async () => {
    const user = userEvent.setup();
    mockedApi.projects.list.mockResolvedValueOnce({
      data: {
        data: [
          { id: 'proj-open-p1', name: 'Billing Upgrade', priority: 1, project_type_name: 'Core' },
        ],
        pagination: { total: 620 },
      },
    });

    renderWithQuery(
      <AddProjectsModal
        isOpen={true}
        onClose={jest.fn()}
        person={underPerson}
        filters={reportFilters}
        roles={sampleRoles}
        scenarioId="baseline"
      />
    );

    expect(await screen.findByText(/Showing the first 1 of 620 projects/i)).toBeInTheDocument();

    const searchInput = screen.getByPlaceholderText(/Search projects/i);
    await user.type(searchInput, 'NonExistentXYZ');
    expect(screen.getByText(/No projects match "NonExistentXYZ"/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Clear search' }));
    expect(screen.getByText('Billing Upgrade')).toBeInTheDocument();
  });

  it('F10: switches top banner to danger styling when consecutive assignments push utilization over 100%', async () => {
    renderWithQuery(
      <AddProjectsModal
        isOpen={true}
        onClose={jest.fn()}
        person={{ ...underPerson, utilization: 115 }}
        filters={reportFilters}
        roles={sampleRoles}
        scenarioId="baseline"
      />
    );

    const bannerText = await screen.findByText(/Allocated at 115% \(15% over capacity\)/i);
    expect(bannerText.closest('.util-modal-banner')).toHaveClass('util-modal-banner--danger');
  });
});
