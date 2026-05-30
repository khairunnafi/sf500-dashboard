import React, { useEffect, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Badge } from '@/components/ui/badge';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useToast } from '@/hooks/use-toast';
import { Plus, Edit2, Trash2, MoreVertical, Search, Loader2, ChevronLeft, ChevronRight } from 'lucide-react';
import { Switch } from '@/components/ui/switch';
import {
  getAllUserProfiles,
  createNewUser,
  updateUserProfile,
  deleteUser,
  UserProfile,
  supabase,
} from '@/lib/supabase';

const UserManagement: React.FC = () => {
  const [users, setUsers] = useState<UserProfile[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchQuery, setSearchQuery] = useState('');
  const [roleFilter, setRoleFilter] = useState('all');
  const PAGE_SIZE = 5;
  const [userPage, setUserPage] = useState(1);
  const [isAddDialogOpen, setIsAddDialogOpen] = useState(false);
  const [isEditDialogOpen, setIsEditDialogOpen] = useState(false);
  const [selectedUser, setSelectedUser] = useState<UserProfile | null>(null);
  const { toast } = useToast();

  const [newUser, setNewUser] = useState({
    full_name: '',
    email: '',
    password: '',
    role: 'user' as 'admin' | 'user' | 'technical',
    status: 'active' as 'active' | 'inactive' | 'suspended',
  });

  const [editUser, setEditUser] = useState({
    full_name: '',
    role: 'user' as 'admin' | 'user' | 'technical',
    phone: '',
    wa_notify: false,
  });

  useEffect(() => { loadUsers(); }, []);
  useEffect(() => { setUserPage(1); }, [searchQuery, roleFilter]);

  const loadUsers = async () => {
    setLoading(true);
    const data = await getAllUserProfiles();
    setUsers(data);
    setLoading(false);
  };

  const handleAddUser = async () => {
    if (!newUser.full_name || !newUser.email || !newUser.password) {
      toast({ title: 'Please fill in all required fields', variant: 'destructive' });
      return;
    }
    if (newUser.password.length < 8) {
      toast({ title: 'Password must be at least 8 characters', variant: 'destructive' });
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(newUser.email)) {
      toast({ title: 'Please enter a valid email address', variant: 'destructive' });
      return;
    }
    const success = await createNewUser(newUser);
    if (success) {
      toast({ title: 'User created', description: newUser.full_name });
      setIsAddDialogOpen(false);
      setNewUser({ full_name: '', email: '', password: '', role: 'user', status: 'active' });
      loadUsers();
    } else {
      toast({ title: 'Failed to create user. Email may already exist.', variant: 'destructive' });
    }
  };

  const handleEditUser = async () => {
    if (!selectedUser) return;
    const { error } = await supabase
      .from('user_profiles')
      .update({
        name: editUser.full_name,
        role: editUser.role,
        phone: editUser.phone || null,
        wa_notify: editUser.wa_notify,
        updated_at: new Date().toISOString(),
      })
      .eq('user_id', selectedUser.id);
    if (error) {
      console.error('handleEditUser error:', error);
      toast({ title: 'Failed to update user', description: error.message, variant: 'destructive' });
      return;
    }
    toast({ title: 'User updated', description: editUser.full_name });
    setIsEditDialogOpen(false);
    setSelectedUser(null);
    loadUsers();
  };

  const handleDeleteUser = async (userId: string, userName: string) => {
    if (!confirm(`Delete user: ${userName}?`)) return;
    const success = await deleteUser(userId);
    if (success) {
      toast({ title: 'User deleted', description: userName });
      loadUsers();
    } else {
      toast({ title: 'Failed to delete user', variant: 'destructive' });
    }
  };

  const openEditDialog = (user: UserProfile) => {
    setSelectedUser(user);
    setEditUser({ full_name: user.full_name || user.name || '', role: user.role, phone: user.phone || '', wa_notify: user.wa_notify ?? false });
    setIsEditDialogOpen(true);
  };

  const filteredUsers = users.filter((user) => {
    const matchesSearch =
      user.full_name?.toLowerCase().includes(searchQuery.toLowerCase()) ||
      user.email?.toLowerCase().includes(searchQuery.toLowerCase());
    const matchesRole = roleFilter === 'all' || user.role === roleFilter;
    return matchesSearch && matchesRole;
  });

  const formatDate = (dateString?: string) => {
    if (!dateString) return '—';
    const d = new Date(dateString);
    return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${String(d.getFullYear()).slice(-2)}`;
  };

  const userTotalPages = Math.max(1, Math.ceil(filteredUsers.length / PAGE_SIZE));
  const pagedUsers = filteredUsers.slice((userPage - 1) * PAGE_SIZE, userPage * PAGE_SIZE);

  const adminCount = users.filter((u) => u.role === 'admin').length;
  const technicalCount = users.filter((u) => u.role === 'technical').length;
  const userCount = users.filter((u) => u.role === 'user').length;

  return (
    <div className="space-y-6">

      {/* Summary stats */}
      <div className="grid grid-cols-4 gap-4">
        {[
          { label: 'Total', value: users.length, color: 'text-foreground' },
          { label: 'Admins', value: adminCount, color: 'text-primary' },
          { label: 'Technical', value: technicalCount, color: 'text-blue-600' },
          { label: 'Users', value: userCount, color: 'text-muted-foreground' },
        ].map((stat) => (
          <div key={stat.label} className="bg-muted/60 rounded-xl p-4 text-center border border-border">
            <div className={`text-2xl font-bold ${stat.color}`}>{stat.value}</div>
            <div className="text-xs text-muted-foreground font-medium mt-0.5">{stat.label}</div>
          </div>
        ))}
      </div>

      {/* Toolbar */}
      <div className="flex items-center gap-3">
        <div className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-muted-foreground" />
          <Input
            placeholder="Search by name or email…"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            className="pl-9"
          />
        </div>
        <Select value={roleFilter} onValueChange={setRoleFilter}>
          <SelectTrigger className="w-36">
            <SelectValue placeholder="All Roles" />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value="all">All Roles</SelectItem>
            <SelectItem value="admin">Admin</SelectItem>
            <SelectItem value="technical">Technical</SelectItem>
            <SelectItem value="user">User</SelectItem>
          </SelectContent>
        </Select>
        <Button onClick={() => setIsAddDialogOpen(true)} className="gap-2 bg-emerald-600 hover:bg-emerald-700 text-white">
          <Plus className="h-4 w-4" /> Add User
        </Button>
      </div>

      {/* Table */}
      <div className="rounded-xl border border-border overflow-hidden bg-card">
        <Table>
          <TableHeader>
            <TableRow className="bg-muted/50">
              <TableHead className="font-semibold">Name</TableHead>
              <TableHead className="font-semibold">Email</TableHead>
              <TableHead className="font-semibold">Role</TableHead>
              <TableHead className="font-semibold">Joined</TableHead>
              <TableHead className="w-12" />
            </TableRow>
          </TableHeader>
          <TableBody>
            {loading ? (
              <TableRow>
                <TableCell colSpan={5} className="text-center py-12 text-muted-foreground">
                  <Loader2 className="h-6 w-6 animate-spin mx-auto mb-2" />
                  Loading users…
                </TableCell>
              </TableRow>
            ) : filteredUsers.length === 0 ? (
              <TableRow>
                <TableCell colSpan={5} className="text-center py-12 text-muted-foreground">
                  No users found
                </TableCell>
              </TableRow>
            ) : (
              pagedUsers.map((user) => (
                <TableRow key={user.id} className="hover:bg-muted/40 transition-colors">
                  <TableCell className="font-medium">{user.full_name || user.name || '—'}</TableCell>
                  <TableCell className="text-muted-foreground">{user.email || '—'}</TableCell>
                  <TableCell>
                    <Badge className="bg-slate-200 text-slate-700 border-none text-xs">
                      {user.role === 'admin' ? 'Admin' : user.role === 'technical' ? 'Technical' : 'User'}
                    </Badge>
                  </TableCell>
                  <TableCell className="text-sm text-muted-foreground">{formatDate(user.created_at)}</TableCell>
                  <TableCell>
                    <DropdownMenu modal={false}>
                      <DropdownMenuTrigger asChild>
                        <button
                          type="button"
                          className="inline-flex items-center justify-center text-muted-foreground hover:text-foreground transition-colors"
                        >
                          <MoreVertical className="h-4 w-4" />
                        </button>
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="w-28">
                        <DropdownMenuItem onClick={() => openEditDialog(user)} className="cursor-pointer">
                          <Edit2 className="h-3 w-3 mr-2" /> Edit
                        </DropdownMenuItem>
                        <DropdownMenuItem
                          onClick={() => handleDeleteUser(user.id, user.full_name || user.email || 'user')}
                          className="cursor-pointer text-red-600 focus:text-red-600"
                        >
                          <Trash2 className="h-3 w-3 mr-2" /> Delete
                        </DropdownMenuItem>
                      </DropdownMenuContent>
                    </DropdownMenu>
                  </TableCell>
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
        {!loading && filteredUsers.length > 0 && (
          <div className="flex items-center justify-between px-4 py-3 border-t border-border text-sm text-muted-foreground">
            <span>Page {userPage} of {userTotalPages} · {filteredUsers.length} records</span>
            <div className="flex items-center gap-0.5">
              <button type="button" onClick={() => setUserPage((p) => p - 1)} disabled={userPage === 1}
                className="p-1.5 rounded hover:bg-muted disabled:opacity-40 disabled:cursor-not-allowed transition-colors">
                <ChevronLeft className="h-4 w-4" />
              </button>
              <button type="button" onClick={() => setUserPage((p) => p + 1)} disabled={userPage >= userTotalPages}
                className="p-1.5 rounded hover:bg-muted disabled:opacity-40 disabled:cursor-not-allowed transition-colors">
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Add User Dialog */}
      <Dialog open={isAddDialogOpen} onOpenChange={(open) => {
        setIsAddDialogOpen(open);
        if (!open) setTimeout(() => document.body.style.removeProperty('pointer-events'), 0);
      }}>
        <DialogContent className="sm:max-w-md bg-card rounded-2xl">
          <DialogHeader>
            <DialogTitle className="text-lg font-bold">Add User</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 pt-2">
            <div className="space-y-2">
              <Label>Full Name</Label>
              <Input value={newUser.full_name} onChange={(e) => setNewUser({ ...newUser, full_name: e.target.value })} placeholder="Enter full name" />
            </div>
            <div className="space-y-2">
              <Label>Email</Label>
              <Input type="email" value={newUser.email} onChange={(e) => setNewUser({ ...newUser, email: e.target.value })} placeholder="user@example.com" />
            </div>
            <div className="space-y-2">
              <Label>Password</Label>
              <Input type="password" value={newUser.password} onChange={(e) => setNewUser({ ...newUser, password: e.target.value })} placeholder="Min. 8 characters" />
            </div>
            <div className="space-y-2">
              <Label>Role</Label>
              <Select value={newUser.role} onValueChange={(v: 'admin' | 'user' | 'technical') => setNewUser({ ...newUser, role: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="admin">Admin</SelectItem>
                  <SelectItem value="technical">Technical</SelectItem>
                  <SelectItem value="user">User</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex gap-3 pt-2">
              <Button variant="outline" className="flex-1 border-slate-300" onClick={() => setIsAddDialogOpen(false)}>Cancel</Button>
              <Button className="flex-1 bg-emerald-600 hover:bg-emerald-700 text-white" onClick={handleAddUser}>Create User</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Edit User Dialog */}
      <Dialog open={isEditDialogOpen} onOpenChange={(open) => {
        setIsEditDialogOpen(open);
        if (!open) setTimeout(() => document.body.style.removeProperty('pointer-events'), 0);
      }}>
        <DialogContent className="sm:max-w-md bg-card rounded-2xl">
          <DialogHeader>
            <DialogTitle className="text-lg font-bold">Edit User</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 pt-2">
            <div className="space-y-2">
              <Label>Full Name</Label>
              <Input value={editUser.full_name} onChange={(e) => setEditUser({ ...editUser, full_name: e.target.value })} placeholder="Enter full name" />
            </div>
            <div className="space-y-2">
              <Label>Phone Number</Label>
              <Input value={editUser.phone} onChange={(e) => setEditUser({ ...editUser, phone: e.target.value })} placeholder="+60123456789" />
              <p className="text-xs text-muted-foreground">International format — e.g. +60123456789</p>
            </div>
            <div className="space-y-2">
              <Label>Role</Label>
              <Select value={editUser.role} onValueChange={(v: 'admin' | 'user' | 'technical') => setEditUser({ ...editUser, role: v })}>
                <SelectTrigger><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="admin">Admin</SelectItem>
                  <SelectItem value="technical">Technical</SelectItem>
                  <SelectItem value="user">User</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <div className="flex items-center justify-between rounded-lg border border-border p-3 bg-muted/30">
              <div>
                <Label className="text-sm font-medium">WhatsApp Alarm Alerts</Label>
                <p className="text-xs text-muted-foreground mt-0.5">Send alarm notifications to this user via WhatsApp</p>
              </div>
              <Switch
                checked={editUser.wa_notify}
                onCheckedChange={(v) => setEditUser({ ...editUser, wa_notify: v })}
              />
            </div>
            <div className="flex gap-3 pt-2">
              <Button variant="outline" className="flex-1 border-slate-300" onClick={() => setIsEditDialogOpen(false)}>Cancel</Button>
              <Button className="flex-1 bg-emerald-600 hover:bg-emerald-700 text-white" onClick={handleEditUser}>Save Changes</Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>

    </div>
  );
};

export default UserManagement;
