const accountId = '111122223333';
const region = 'ap-northeast-2';
const redisHost = 'redis.example.com';
const databaseHost = 'db.example.com';

type SecretVersion = { readonly id: string; readonly value: string };
type SecretsManagerInput = {
  readonly Name?: string;
  readonly SecretId?: string;
  readonly SecretString?: string;
  readonly ClientRequestToken?: string;
  readonly VersionId?: string;
};

type SecretWrite = { readonly name: string; readonly value: string };

const secretsManagerError = (type: string, message: string): Response =>
  Response.json({ __type: type, message }, { status: 400 });

const secretsManager = (
  secrets: Map<string, SecretVersion[]>,
  writes: SecretWrite[],
  action: string,
  input: SecretsManagerInput,
): Response => {
  const prefix = `arn:aws:secretsmanager:${region}:${accountId}:secret:`;
  const name = (input.Name ?? input.SecretId ?? '').replace(prefix, '');
  if (action === 'CreateSecret') secrets.set(name, []);
  const versions = secrets.get(name);
  if (versions === undefined) return secretsManagerError('ResourceNotFoundException', `${action} ${name}`);

  const secret = { ARN: `${prefix}${name}`, Name: name };
  const stagesOf = (version: SecretVersion) => {
    if (version === versions.at(-1)) return ['AWSCURRENT'];
    return version === versions.at(-2) ? ['AWSPREVIOUS'] : [];
  };
  switch (action) {
    case 'CreateSecret':
    case 'DescribeSecret':
    case 'GetResourcePolicy':
      return Response.json(secret);
    case 'PutSecretValue': {
      const { ClientRequestToken: id = '', SecretString: value = '' } = input;
      versions.push({ id, value });
      writes.push({ name, value });
      return Response.json({ ...secret, VersionId: id });
    }
    case 'ListSecretVersionIds':
      return Response.json({
        ...secret,
        Versions: versions.map((version) => ({ VersionId: version.id, VersionStages: stagesOf(version) })),
      });
    case 'GetSecretValue': {
      const version = versions.find(({ id }) => id === input.VersionId);
      if (version === undefined) return secretsManagerError('ResourceNotFoundException', `${action} ${name} ${input.VersionId}`);
      return Response.json({ ...secret, VersionId: version.id, SecretString: version.value, VersionStages: stagesOf(version) });
    }
    case 'DeleteSecret':
      secrets.delete(name);
      return Response.json(secret);
    default:
      return secretsManagerError('InvalidAction', action);
  }
};

const xml = (tag: string, content: string): string => `<${tag}>${content}</${tag}>`;
const xmlOf = (values: Readonly<Record<string, string | number | boolean>>): string =>
  Object.entries(values)
    .map(([tag, value]) => xml(tag, String(value)))
    .join('');

const replicationGroup = (id: string): string =>
  xml(
    'ReplicationGroup',
    xmlOf({
      ReplicationGroupId: id,
      Status: 'available',
      AutomaticFailover: 'enabled',
      MultiAZ: 'enabled',
      ClusterEnabled: false,
      AuthTokenEnabled: true,
      TransitEncryptionEnabled: true,
      TransitEncryptionMode: 'required',
      AtRestEncryptionEnabled: true,
    }) +
      xml('MemberClusters', xml('ClusterId', `${id}-001`) + xml('ClusterId', `${id}-002`)) +
      xml('NodeGroups', xml('NodeGroup', xml('PrimaryEndpoint', xmlOf({ Address: redisHost, Port: 6379 })))),
  );

const acceptedTokens = (tokens: readonly string[], added: string, strategy: string | null): readonly string[] =>
  strategy === 'SET' ? [added] : [...tokens, added].slice(-2);

const queryApi = (action: string) => {
  const answer = (result: string, status = 200) => new Response(result, { status, headers: { 'content-type': 'text/xml' } });
  return {
    succeeded: (result: string) => answer(xml(`${action}Response`, xml(`${action}Result`, result))),
    failed: (Code: string, status: number, Message = '') =>
      answer(xml('ErrorResponse', xml('Error', xmlOf({ Code, Message }))), status),
  };
};

const databaseFields = [
  'AllocatedStorage',
  'BackupRetentionPeriod',
  'CopyTagsToSnapshot',
  'DBInstanceClass',
  'DBInstanceIdentifier',
  'DBName',
  'DeletionProtection',
  'Engine',
  'EngineVersion',
  'MasterUsername',
  'MaxAllocatedStorage',
  'MultiAZ',
  'StorageEncrypted',
  'StorageType',
] as const;

const databaseInstance = (created: URLSearchParams): string =>
  xml(
    'DBInstance',
    xmlOf({
      ...Object.fromEntries(databaseFields.map((field) => [field, created.get(field) ?? ''])),
      DBInstanceArn: `arn:aws:rds:${region}:${accountId}:db:${created.get('DBInstanceIdentifier')}`,
      DBInstanceStatus: 'available',
      DbiResourceId: 'db-FAKE',
      PerformanceInsightsEnabled: true,
    }) +
      xml('DBParameterGroups', xml('DBParameterGroup', xmlOf({ DBParameterGroupName: created.get('DBParameterGroupName') ?? '' }))) +
      xml('DBSubnetGroup', xmlOf({ DBSubnetGroupName: created.get('DBSubnetGroupName') ?? '' })) +
      xml('Endpoint', xmlOf({ Address: databaseHost, Port: 5432 })) +
      xml(
        'VpcSecurityGroups',
        xml('VpcSecurityGroupMembership', xmlOf({ VpcSecurityGroupId: created.get('VpcSecurityGroupIds.VpcSecurityGroupId.1') ?? '' })),
      ),
  );

const rds = (instances: Map<string, URLSearchParams>, passwords: string[], form: URLSearchParams): Response => {
  const action = form.get('Action') ?? '';
  const id = form.get('DBInstanceIdentifier') ?? '';
  const { succeeded, failed } = queryApi(action);
  if (action === 'DescribeDBInstances') return succeeded(xml('DBInstances', [...instances.values()].map(databaseInstance).join('')));
  if (action === 'CreateDBInstance') instances.set(id, form);
  const instance = instances.get(id);
  if (instance === undefined) return failed('DBInstanceNotFound', 404);
  const password = form.get('MasterUserPassword');
  switch (action) {
    case 'CreateDBInstance':
    case 'ModifyDBInstance':
      if (password !== null) passwords.push(password);
      return succeeded(databaseInstance(instance));
    case 'DeleteDBInstance':
      instances.delete(id);
      return succeeded(databaseInstance(instance));
    default:
      return failed('InvalidAction', 400, action);
  }
};

const elastiCache = (groups: Set<string>, tokens: string[], form: URLSearchParams): Response => {
  const action = form.get('Action') ?? '';
  const id = form.get('ReplicationGroupId') ?? '';
  const token = form.get('AuthToken');
  if (token !== null) tokens.splice(0, tokens.length, ...acceptedTokens(tokens, token, form.get('AuthTokenUpdateStrategy')));
  if (action === 'CreateReplicationGroup') groups.add(id);
  const { succeeded, failed } = queryApi(action);
  switch (action) {
    case 'CreateReplicationGroup':
    case 'ModifyReplicationGroup':
      return succeeded(replicationGroup(id));
    case 'DeleteReplicationGroup':
      groups.delete(id);
      return succeeded(replicationGroup(id));
    case 'DescribeReplicationGroups':
      return groups.has(id)
        ? succeeded(xml('ReplicationGroups', replicationGroup(id)))
        : failed('ReplicationGroupNotFoundFault', 404);
    default:
      return failed('InvalidAction', 400, action);
  }
};

export const startFakeAws = () => {
  const secrets = new Map<string, SecretVersion[]>();
  const secretWrites: SecretWrite[] = [];
  const groups = new Set<string>();
  const redisTokens: string[] = [];
  const instances = new Map<string, URLSearchParams>();
  const ownerPasswords: string[] = [];
  const server = Bun.serve({
    port: 0,
    async fetch(request) {
      const [service, action = ''] = (request.headers.get('x-amz-target') ?? '').split('.');
      if (service === 'secretsmanager') return secretsManager(secrets, secretWrites, action, (await request.json()) as SecretsManagerInput);
      const form = new URLSearchParams(await request.text());
      return form.get('Action')?.includes('DBInstance')
        ? rds(instances, ownerPasswords, form)
        : elastiCache(groups, redisTokens, form);
    },
  });
  return {
    url: `http://127.0.0.1:${server.port}`,
    writesTo: (name: string): readonly string[] => secretWrites.filter((write) => write.name === name).map(({ value }) => value),
    redisTokens: redisTokens as readonly string[],
    ownerPasswords: ownerPasswords as readonly string[],
    stop: () => server.stop(true),
  };
};
