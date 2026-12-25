def test_roster_is_admin_only_and_excludes_secrets(client, account):
    uid, credentials, _, author = account()
    _, _, _, admin = account('admin')
    assert client.get('/admin/users', headers=author).status_code == 403
    response = client.get('/admin/users', headers=admin)
    assert response.status_code == 200
    row = next(item for item in response.json() if item['id'] == uid)
    assert set(row) == {'id', 'full_name', 'email', 'role', 'status', 'last_login'}
    assert row['email'] == credentials['email']
    assert row['role'] == 'author'
    assert row['status'] == 'active'
    assert row['last_login'] is not None
