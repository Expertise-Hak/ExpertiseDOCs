def test_roster_is_admin_only_and_excludes_secrets(client, account):
    uid, credentials, _, author = account()
    _, _, _, admin = account('admin')
    _, _, _, secretary = account('IECC_secretary')
    assert client.get('/admin/users', headers=author).status_code == 403
    assert client.get('/admin/audit', headers=secretary).status_code == 403
    assert client.get('/admin/audit/export', headers=secretary).status_code == 403
    response = client.get('/admin/users', headers=admin)
    assert response.status_code == 200
    row = next(item for item in response.json() if item['id'] == uid)
    assert set(row) == {'id', 'full_name', 'email', 'role', 'status', 'last_login'}
    assert row['email'] == credentials['email']
    assert row['role'] == 'author'
    assert row['status'] == 'active'
    assert row['last_login'] is not None


def test_last_active_admin_cannot_be_removed(client, account):
    uid, _, _, admin = account('admin')
    path = f'/admin/users/{uid}'
    assert client.patch(path + '/role', json={'role_name': 'author'}, headers=admin).status_code == 409
    assert client.patch(path + '/status', json={'status': 'blocked'}, headers=admin).status_code == 409
    second, _, _, _ = account('admin')
    assert client.patch(f'/admin/users/{second}/status', json={'status': 'blocked'}, headers=admin).status_code == 200
    assert client.patch(path + '/role', json={'role_name': 'author'}, headers=admin).status_code == 409
    assert client.patch(f'/admin/users/{second}/status', json={'status': 'active'}, headers=admin).status_code == 200
    assert client.patch(path + '/role', json={'role_name': 'author'}, headers=admin).status_code == 200
    assert client.get('/admin/users', headers=admin).status_code == 403
