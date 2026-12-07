package com.immodel.moca;

import android.os.CancellationSignal;
import androidx.core.content.ContextCompat;
import androidx.credentials.ClearCredentialStateRequest;
import androidx.credentials.CreateCredentialResponse;
import androidx.credentials.CreateRestoreCredentialRequest;
import androidx.credentials.CreateRestoreCredentialResponse;
import androidx.credentials.Credential;
import androidx.credentials.CredentialManager;
import androidx.credentials.CredentialManagerCallback;
import androidx.credentials.GetCredentialRequest;
import androidx.credentials.GetCredentialResponse;
import androidx.credentials.GetRestoreCredentialOption;
import androidx.credentials.RestoreCredential;
import androidx.credentials.exceptions.ClearCredentialException;
import androidx.credentials.exceptions.CreateCredentialException;
import androidx.credentials.exceptions.GetCredentialException;
import androidx.credentials.exceptions.NoCredentialException;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.util.concurrent.Executor;

/**
 * Google Play 자격증명 복원(Restore Credentials).
 * 로그인 후 기기에 "복원 키"를 만들어 두면 구글 백업으로 새 폰에 옮겨지고,
 * 새 폰에서 앱을 처음 열 때 그 키로 서버가 본인을 확인해 자동 로그인한다.
 * 키 생성/조회 JSON은 WebAuthn 형식이며 검증은 서버(/api/restore-key)가 한다.
 */
@CapacitorPlugin(name = "RestoreCredential")
public class RestoreCredentialPlugin extends Plugin {

    private CredentialManager cm() { return CredentialManager.create(getContext()); }
    private Executor main() { return ContextCompat.getMainExecutor(getContext()); }

    /** 복원 키 생성. requestJson = 서버가 준 PublicKeyCredentialCreationOptions */
    @PluginMethod
    public void create(PluginCall call) {
        CreateRestoreCredentialRequest req = new CreateRestoreCredentialRequest(call.getString("requestJson", ""), true);
        cm().createCredentialAsync(getActivity(), req, new CancellationSignal(), main(),
                new CredentialManagerCallback<CreateCredentialResponse, CreateCredentialException>() {
                    @Override
                    public void onResult(CreateCredentialResponse r) {
                        JSObject ret = new JSObject();
                        ret.put("responseJson", ((CreateRestoreCredentialResponse) r).getResponseJson());
                        call.resolve(ret);
                    }

                    @Override
                    public void onError(CreateCredentialException e) { call.reject(e.getMessage(), "FAILED"); }
                });
    }

    /** 복원 키 조회. 키가 없으면 responseJson 없이 resolve (오류 아님) */
    @PluginMethod
    public void get(PluginCall call) {
        GetCredentialRequest req = new GetCredentialRequest.Builder()
                .addCredentialOption(new GetRestoreCredentialOption(call.getString("requestJson", "")))
                .build();
        cm().getCredentialAsync(getActivity(), req, new CancellationSignal(), main(),
                new CredentialManagerCallback<GetCredentialResponse, GetCredentialException>() {
                    @Override
                    public void onResult(GetCredentialResponse r) {
                        Credential c = r.getCredential();
                        JSObject ret = new JSObject();
                        if (c instanceof RestoreCredential) ret.put("responseJson", ((RestoreCredential) c).getAuthenticationResponseJson());
                        call.resolve(ret);
                    }

                    @Override
                    public void onError(GetCredentialException e) {
                        if (e instanceof NoCredentialException) call.resolve(new JSObject());
                        else call.reject(e.getMessage(), "FAILED");
                    }
                });
    }

    /** 로그아웃 시 복원 키 삭제 (안 지우면 다음에 앱을 열 때 다시 자동 로그인됨) */
    @PluginMethod
    public void clear(PluginCall call) {
        ClearCredentialStateRequest req = new ClearCredentialStateRequest(ClearCredentialStateRequest.TYPE_CLEAR_RESTORE_CREDENTIAL);
        cm().clearCredentialStateAsync(req, new CancellationSignal(), main(),
                new CredentialManagerCallback<Void, ClearCredentialException>() {
                    @Override
                    public void onResult(Void v) { call.resolve(); }

                    @Override
                    public void onError(ClearCredentialException e) { call.reject(e.getMessage(), "FAILED"); }
                });
    }
}
