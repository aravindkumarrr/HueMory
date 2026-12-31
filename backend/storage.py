from pathlib import Path
from tempfile import NamedTemporaryFile

import boto3
from botocore.config import Config
from botocore.exceptions import ClientError


class LocalPhotos:
    def __init__(self, directory: Path):
        self.directory = directory
        self.directory.mkdir(parents=True, exist_ok=True)

    def put(self, key, data):
        target = self.directory / key
        target.parent.mkdir(parents=True, exist_ok=True)
        with NamedTemporaryFile(dir=target.parent, delete=False) as temporary:
            pending = Path(temporary.name)
        try:
            pending.write_bytes(data)
            pending.replace(target)
        finally:
            pending.unlink(missing_ok=True)

    def get(self, key):
        return (self.directory / key).read_bytes()

    def etag(self, key):
        stat = (self.directory / key).stat()
        return f'"{stat.st_mtime_ns:x}-{stat.st_size:x}"'

    def delete(self, key):
        (self.directory / key).unlink(missing_ok=True)


class BucketPhotos:
    def __init__(self, bucket, endpoint):
        self.bucket = bucket
        config = Config(signature_version="s3v4", s3={"addressing_style": "path"}) if endpoint else None
        self.client = boto3.client("s3", endpoint_url=endpoint, config=config)

    def put(self, key, data):
        self.client.put_object(Bucket=self.bucket, Key=key, Body=data, ContentType="image/jpeg")

    def get(self, key):
        try:
            result = self.client.get_object(Bucket=self.bucket, Key=key)
        except ClientError as error:
            if error.response["Error"]["Code"] in {"NoSuchKey", "404"}:
                raise FileNotFoundError(key) from error
            raise
        with result["Body"] as body:
            return body.read()

    def etag(self, key):
        try:
            return self.client.head_object(Bucket=self.bucket, Key=key)["ETag"]
        except ClientError as error:
            code = error.response["Error"]["Code"]
            # S3 can report a missing thumbnail as 403 for roles without ListBucket.
            if code in {"NoSuchKey", "404", "NotFound"} or (key.endswith("-thumb.jpg") and code in {"403", "AccessDenied"}):
                raise FileNotFoundError(key) from error
            raise

    def delete(self, key):
        self.client.delete_object(Bucket=self.bucket, Key=key)
